import {
  type LeadMessage,
  type MessageChannel,
  prisma,
  repositories,
  type SendingAccountKind,
} from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import type { LeadConversationDto, LeadConversationMessageDto } from "@huglead/shared/dtos";
import { isSameLinkedinPost, linkedinPostId } from "@huglead/shared/utils";
import fc from "fast-check";
import { HTTPException } from "hono/http-exception";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { vi } from "vitest";
import type { EngineMessage } from "../../src/engine/messages.js";
import { UnipileError } from "../../src/engine/vendors/unipile.js";
import { leadMessageService, unipileWebhookService } from "../../src/services/index.js";
import { jobDelays, sentJobs, settleBackgroundWork } from "./cloudflare-workers.js";
import { serveDurableObjects } from "./durable-objects.js";
import { written } from "./engine-leads.js";
import { deliverJobs } from "./engine-profile.js";
import type { FakePerson } from "./fake-linkedin.js";
import type { FakeEmail } from "./fake-mailboxes.js";
import type { FakePost } from "./fake-posts.js";
import {
  type FakeUnipile,
  offsetHandling,
  type Person,
  type UnipileEvent,
} from "./fake-unipile.js";
import { routeOrigin } from "./fetch-routes.js";
import { answerSeen, seedReadyLead } from "./lead-email.js";
import type { OrganizationRoster } from "./organization-roster.js";
import { UNIPILE_ORIGIN } from "./sending.js";

const TEXTS = ["Does Thursday work?", "Or would Friday suit you?"] as const;
const ANSWERS = [
  ...TEXTS,
  `${TEXTS[0]}\n\n> Tell me more`,
  `${TEXTS[0]}\n\n> How about Friday?`,
  "Book here: https://cal.example/a",
  "Book here: https://cal.example/b",
] as const;
const ANSWERS_TO_CONFUSE = [
  [0, 1],
  [0, 1, 2],
  [0, 2, 3],
  [1, 4, 5],
] as const;
const SUBJECTS = ["Your invoicing question", "Late invoices"] as const;
const PATIENCE = 4;
const MORE_THAN_ONE_LOOK_READS = 300;
const STRANGER = "someone.else@example.com";
const SEND_CALL = /\/(?:send|comments|relation-requests)$/u;

export const sendKinds = [
  "email",
  "comment",
  "request",
  "message",
  "email answer",
  "message answer",
] as const;

export type SendKind = (typeof sendKinds)[number];

const CHANNELS: Readonly<Record<SendKind, MessageChannel>> = {
  comment: "reply",
  email: "email",
  "email answer": "email",
  message: "direct",
  "message answer": "direct",
  request: "direct",
};

const REFUSALS = {
  gone: { status: httpStatus.NOT_FOUND, type: "provider/resource_not_found" },
  refused: { status: httpStatus.UNPROCESSABLE_CONTENT, type: "provider/unprocessable_entity" },
  "signed out": { status: httpStatus.UNAUTHORIZED, type: "provider/invalid_authorization" },
  "too many calls": { status: httpStatus.TOO_MANY_REQUESTS, type: "api/too_many_requests" },
} as const;

const UNCLEAR = {
  "server error": { status: httpStatus.BAD_GATEWAY, type: "provider/server_error" },
  "too many sends": { status: httpStatus.TOO_MANY_REQUESTS, type: "provider/too_many_requests" },
} as const;

type Refusal = keyof typeof REFUSALS;
type Unclear = keyof typeof UNCLEAR;

const rarely = fc.oneof(
  { arbitrary: fc.constant(false), weight: 4 },
  { arbitrary: fc.constant(true), weight: 1 },
);

const veryRarely = fc.oneof(
  { arbitrary: fc.constant(false), weight: 14 },
  { arbitrary: fc.constant(true), weight: 1 },
);

const resultArbitrary = fc.oneof(
  fc.record({
    answer: fc.constantFrom("accepted", "accepted without id"),
    copy: fc.constantFrom("late", "listed"),
  }),
  fc.record({
    answer: fc.oneof(
      { arbitrary: fc.constantFrom<Refusal[]>("gone", "refused", "too many calls"), weight: 4 },
      { arbitrary: fc.constant<Refusal>("signed out"), weight: 1 },
    ),
    copy: fc.constant("none"),
  }),
  {
    arbitrary: fc.record({
      answer: fc.constantFrom<Array<Unclear | "cut off" | "killed">>(
        "cut off",
        "killed",
        "server error",
        "too many sends",
      ),
      copy: fc.constantFrom("late", "late", "listed", "none"),
    }),
    weight: 3,
  },
);

type SendResult = typeof resultArbitrary extends fc.Arbitrary<infer T> ? T : never;

const editArbitrary = fc.record({
  address: fc.constantFrom(0, 1, 2, 2, 3),
  words: fc.constantFrom(0, 0, 0, 1),
});

type Edit = typeof editArbitrary extends fc.Arbitrary<infer T> ? T : never;

const tab = fc.constantFrom(0, 1);

const pressArbitrary = fc.record({
  edit: fc.option(editArbitrary),
  isOutdated: rarely,
  isRepeated: rarely,
  isTwice: rarely,
  result: resultArbitrary,
  tab,
  words: fc.constantFrom<number[]>(0, 1),
});

type PressStep = typeof pressArbitrary extends fc.Arbitrary<infer T> ? T : never;

const eventArbitrary = fc.oneof(
  { arbitrary: fc.record({ type: fc.constant("nothing") }), weight: 6 },
  { arbitrary: fc.record({ type: fc.constant("log in again") }), weight: 2 },
  { arbitrary: fc.record({ isLate: rarely, type: fc.constant("bounce") }), weight: 2 },
  fc.record({ isLate: rarely, type: fc.constant("answer") }),
  fc.record({ tab, type: fc.constantFrom("check", "mark sent", "open") }),
  fc.record({ type: fc.constantFrom("connect again", "deliver again", "delete post") }),
  fc.record({ count: fc.constantFrom(1, 60), type: fc.constant("write elsewhere") }),
);

type WorldEvent = typeof eventArbitrary extends fc.Arbitrary<infer T> ? T : never;

interface ShowUp {
  isDatedNow: boolean;
  which: number | "all" | "none";
}

const stepArbitrary = fc.record({
  event: eventArbitrary,
  isLookFailing: rarely,
  minutes: fc.constantFrom(1, 5, 20, 20),
  press: pressArbitrary.map((press): PressStep | null => press),
  showsUp: fc.record({
    isDatedNow: fc.boolean(),
    which: fc.constantFrom<ShowUp["which"][]>("none", "none", "all"),
  }),
});

export type SendStep = typeof stepArbitrary extends fc.Arbitrary<infer T> ? T : never;

const lostResultArbitrary = fc.oneof(
  {
    arbitrary: fc.record({
      answer: fc.constantFrom<Array<Unclear | "cut off">>("cut off", "server error"),
      copy: fc.constantFrom("late", "late", "listed", "none"),
    }),
    weight: 2,
  },
  fc.record({ answer: fc.constant("accepted without id"), copy: fc.constant("late") }),
);

const lostAnswerArbitrary = (words: readonly number[]) =>
  fc.record({
    event: fc.oneof(
      { arbitrary: fc.record({ tab, type: fc.constant("check") }), weight: 4 },
      { arbitrary: fc.record({ tab, type: fc.constant("mark sent") }), weight: 2 },
      { arbitrary: fc.record({ type: fc.constant("nothing") }), weight: 2 },
      fc.record({ isLate: rarely, type: fc.constantFrom("answer", "bounce") }),
    ),
    isLookFailing: fc.constantFrom(false, false, true),
    minutes: fc.constantFrom(1, 20, 20),
    press: fc.option(
      fc.record({
        edit: fc.constant(null),
        isOutdated: veryRarely,
        isRepeated: veryRarely,
        isTwice: veryRarely,
        result: lostResultArbitrary,
        tab,
        words: fc.constantFrom(...words),
      }),
      { freq: 3 },
    ),
    showsUp: fc.record({
      isDatedNow: fc.constantFrom(false, true, true),
      which: fc.constantFrom<ShowUp["which"][]>("all", "none", "none", 0, 1, 2),
    }),
  });

export const providerArbitrary = fc.record({
  countsLists: fc.boolean(),
  hasOlderMail: fc.boolean(),
  offsets: fc.constantFrom(...offsetHandling),
});

const PLAIN_PRESS: PressStep = {
  edit: null,
  isOutdated: false,
  isRepeated: false,
  isTwice: false,
  result: { answer: "accepted", copy: "listed" },
  tab: 0,
  words: 0,
};

export const plainStep: SendStep = {
  event: { type: "nothing" },
  isLookFailing: false,
  minutes: 1,
  press: PLAIN_PRESS,
  showsUp: { isDatedNow: false, which: "none" },
};

const LOST_UNDER_A_NUMBER_THAT_IS_GONE: readonly SendStep[] = [
  { ...plainStep, press: { ...PLAIN_PRESS, result: { answer: "cut off", copy: "late" } } },
  { ...plainStep, event: { type: "delete post" } },
  {
    ...plainStep,
    minutes: 20,
    press: { ...PLAIN_PRESS, edit: { address: 3, words: 0 } },
    showsUp: { isDatedNow: false, which: "all" },
  },
];

export const lostThenMarkedSent: readonly SendStep[] = [
  { ...plainStep, press: { ...PLAIN_PRESS, result: { answer: "cut off", copy: "late" } } },
  {
    ...plainStep,
    event: { tab: 0, type: "check" },
    isLookFailing: true,
    minutes: 20,
    press: null,
  },
  { ...plainStep, event: { tab: 0, type: "mark sent" }, press: null },
];

const stepsAfter = (start: readonly SendStep[]) =>
  fc.array(stepArbitrary, { maxLength: 4, minLength: 2 }).map((steps) => [...start, ...steps]);

const anyStepsArbitrary = fc.oneof(
  { arbitrary: fc.array(stepArbitrary, { maxLength: 7, minLength: 5 }), weight: 4 },
  { arbitrary: stepsAfter(LOST_UNDER_A_NUMBER_THAT_IS_GONE), weight: 1 },
  { arbitrary: stepsAfter(lostThenMarkedSent), weight: 1 },
);

const LOST = { answer: "cut off", copy: "late" } as const;

const SAID_TWICE_THEN_SOMETHING_ELSE: readonly SendStep[] = [
  {
    ...plainStep,
    press: { ...PLAIN_PRESS, result: { answer: "accepted without id", copy: "late" } },
  },
  { ...plainStep, press: { ...PLAIN_PRESS, result: LOST } },
  { ...plainStep, minutes: 20, press: { ...PLAIN_PRESS, result: LOST, words: 1 } },
  { ...plainStep, isLookFailing: true, minutes: 20, press: null },
];

const lostAnswersArbitrary = fc.constantFrom(...ANSWERS_TO_CONFUSE).chain((words) =>
  fc.oneof(
    fc.array(lostAnswerArbitrary(words), { maxLength: 10, minLength: 6 }),
    fc
      .array(lostAnswerArbitrary(words), { maxLength: 6, minLength: 3 })
      .map((steps) => [...SAID_TWICE_THEN_SOMETHING_ELSE, ...steps]),
  ),
);

function isAnswerKind(kind: SendKind): boolean {
  return kind === "email answer" || kind === "message answer";
}

export function sendStepsArbitrary(kind: SendKind): fc.Arbitrary<SendStep[]> {
  return isAnswerKind(kind)
    ? fc.oneof(anyStepsArbitrary, { arbitrary: lostAnswersArbitrary, weight: 2 })
    : anyStepsArbitrary;
}

interface Written {
  address: string;
  subject: string;
  text: string;
}

type SendRequest = () => Promise<LeadConversationDto>;

interface PressedTab {
  from: Tab;
  request: SendRequest;
}

interface Tab {
  conversation: LeadConversationDto;
  lastPress: PressedTab | null;
  seen: Written;
  toldMissing: ReadonlySet<string>;
}

interface Provided {
  id: string;
}

type ShowCopy = (isDatedNow: boolean) => void;

interface Bounce {
  accountId: string;
  email: object;
}

interface Copy {
  item: Provided;
  pressId: string;
  sendTo: string;
  show: ShowCopy | null;
  text: string;
}

interface Press {
  from: Tab;
  isCurrent: boolean;
  result: SendResult;
  sends: number;
}

type PressedRow = Pick<LeadMessage, "failure" | "pressId" | "sendTo" | "state">;

export type ConnectedAccounts = Record<SendingAccountKind, string>;

interface SendWorldOptions {
  accounts: ConnectedAccounts;
  hasOlderMail?: boolean;
  kind: SendKind;
  organization: OrganizationRoster;
  unipile: FakeUnipile;
}

export async function connectAccount(
  unipile: FakeUnipile,
  { member, organizationId }: OrganizationRoster,
  kind: SendingAccountKind,
  person?: Person,
): Promise<string> {
  const { id, name, provider, user_id } = unipile.addAccount(
    kind === "email" ? "google" : "linkedin",
    person,
  );
  const now = new Date();
  await prisma.sendingAccount.create({
    data: {
      attemptedAt: now,
      connectedAt: now,
      kind,
      name,
      organizationId,
      provider,
      providerUserId: user_id,
      state: id,
      unipileAccountId: id,
      userId: member.id,
    },
  });

  return id;
}

function errorAnswer({ status, type }: { status: number; type: string }): Response {
  return Response.json({ object: "Error", status, title: type, type }, { status });
}

function isOwn({ direction }: LeadConversationMessageDto): boolean {
  return direction === "outgoing";
}

function isLocked({ conversation }: Tab): boolean {
  return conversation.messages.some(
    ({ direction, state }) =>
      direction === "outgoing" &&
      (state === "sending" || state === "unconfirmed" || state === "unchecked"),
  );
}

function isSettled({ state }: Pick<LeadMessage, "state">): boolean {
  return state === "sent" || state === "bounced";
}

function hideLast<K extends string, T extends Record<K, string>>(list: T[], date: K): ShowCopy {
  const hidden = list.splice(-1);

  return (isDatedNow) => {
    if (isDatedNow) {
      hidden.forEach((item) => Object.assign(item, { [date]: new Date().toISOString() }));
    }
    list.push(...hidden);
    list.sort((left, right) => left[date].localeCompare(right[date]));
  };
}

export class SendWorld {
  private readonly bounced = new Set<object>();

  private readonly bounces = new Map<UnipileEvent, Bounce>();

  private readonly copies: Copy[] = [];

  private readonly events: UnipileEvent[] = [];

  private readonly jobs: Array<{ dueAt: number; job: EngineMessage }> = [];

  private readonly options: SendWorldOptions;

  private readonly told = new Set<string>();

  private readonly toldBounced = new Set<object>();

  private readonly wrong: string[] = [];

  private addresses: string[] = [];

  private isLookFailing = false;

  private kill: (() => void) | null = null;

  private leadId = "";

  private missing: ReadonlySet<string> = new Set();

  private person: FakePerson | null = null;

  private readonly posts = new Map<string, FakePost>();

  private press: Press | null = null;

  private tabs: Tab[] = [];

  private written: Written = { address: "", subject: SUBJECTS[0], text: TEXTS[0] };

  private constructor(options: SendWorldOptions) {
    this.options = options;
  }

  public static async open(options: SendWorldOptions): Promise<SendWorld> {
    const world = new SendWorld(options);
    await world.start();

    return world;
  }

  public async take(step: SendStep): Promise<string[]> {
    vi.setSystemTime(Date.now() + step.minutes * time.ONE_MINUTE);

    this.showUp(step.showsUp);
    this.isLookFailing = step.isLookFailing;
    await this.deliverDueJobs();
    await this.see(step.event);

    if (step.press !== null) {
      await this.pressIn(step.press);
    }

    this.isLookFailing = false;
    await this.settle();
    await this.noteMissing();

    return this.wrong;
  }

  public async finish(): Promise<string[]> {
    vi.setSystemTime(Date.now() + time.ONE_DAY + time.ONE_MINUTE);
    this.showUp({ isDatedNow: false, which: "all" });
    await this.logInAgain();
    await this.settle();
    await this.noteMissing();
    this.writeElsewhere(this.options.hasOlderMail === true ? MORE_THAN_ONE_LOOK_READS : 1);

    if (!this.isAnswer) {
      await this.moveOn();
    }

    const last = await this.newTab();
    this.tabs = [last];

    for (let tries = 0; tries < PATIENCE && !(await this.isDone(last)); tries += 1) {
      if (await this.mayPress(last)) {
        await this.pressIn(PLAIN_PRESS);
        await this.settle();
      } else {
        this.show(last, await leadMessageService.check(this.viewer, this.channel));
      }

      await this.noteMissing();
    }

    if (!(await this.isDone(last))) {
      this.wrong.push("Nothing can be sent to this lead any more");
    }

    return this.wrong;
  }

  public async pressedRows(): Promise<PressedRow[]> {
    return prisma.leadMessage.findMany({
      orderBy: { id: "asc" },
      select: { failure: true, pressId: true, sendTo: true, state: true },
      where: { direction: "outgoing", leadId: this.leadId },
    });
  }

  private get isAnswer(): boolean {
    return isAnswerKind(this.options.kind);
  }

  private get channel(): MessageChannel {
    return CHANNELS[this.options.kind];
  }

  private get viewer() {
    const { member, organizationId } = this.options.organization;
    return { leadId: this.leadId, organizationId, userId: member.id };
  }

  private async start(): Promise<void> {
    const { organization, unipile } = this.options;
    const key = randomUUID();
    sentJobs.length = 0;
    serveDurableObjects();
    unipile.requests.length = 0;
    routeOrigin(UNIPILE_ORIGIN, async (request) => this.answer(request));
    await prisma.sendingAccount.updateMany({
      data: { status: "running" },
      where: { organizationId: organization.organizationId },
    });

    if (this.channel === "email") {
      unipile.mailboxes.sent.length = 0;

      if (this.options.hasOlderMail === true) {
        const yesterday = new Date(Date.now() - time.ONE_DAY);
        unipile.mailboxes.keepSent(this.options.accounts.email, STRANGER, yesterday);
      }
    }

    const [first, second] = [this.newAddress(), this.newAddress()];
    this.addresses = [
      first,
      this.inOtherLetters(first) ?? second,
      second,
      this.underAnotherNumber(first) ?? first,
    ];

    const { channel, written: words } = this;
    this.written = { ...words, address: this.addressAt(0) };
    const { id } = await seedReadyLead(organization, {
      lead: {
        editedName: "Robin Renner",
        messages: { [channel]: written(TEXTS[0], channel === "email" ? SUBJECTS[0] : null) },
        ...this.leadAddress(),
      },
      signal:
        channel === "reply"
          ? { externalId: `post:${key}`, source: "linkedin", url: this.written.address }
          : null,
    });
    this.leadId = id;

    if (this.isAnswer) {
      await this.openConversation();
    }

    this.tabs = [await this.newTab(), await this.newTab()];

    if (this.isAnswer && !this.hasWritten(this.tabAt(0))) {
      throw new Error("There is nothing to answer");
    }
  }

  private async openConversation(): Promise<void> {
    const { address, subject, text } = this.written;
    const seen = { address, after: null, text };
    await (this.channel === "email"
      ? leadMessageService.sendEmail(this.viewer, { ...seen, subject })
      : leadMessageService.sendMessage(this.viewer, seen));
    await this.settle();
    this.copies.length = 0;
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await this.happen("answer", false);
    await this.settle();
  }

  private newAddress(): string {
    const { kind, unipile } = this.options;

    switch (this.channel) {
      case "direct": {
        const distance = kind === "request" ? "SECOND_DEGREE" : "FIRST_DEGREE";
        const joined = unipile.linkedin.join(`p-${randomUUID()}`, { distance });
        this.person ??= joined;
        return `https://linkedin.com/in/${joined.slug}`;
      }
      case "email":
        return `t-${randomUUID()}@example.com`;
      case "reply": {
        const post = unipile.posts.publish(`activity:${this.newNumber()}`);
        this.posts.set(post.nativeId, post);
        return this.postAddress(post.nativeId);
      }
    }
  }

  private newNumber(): string {
    return String(Math.floor(Math.random() * 1e15) + 7e18);
  }

  private postAddress(nativeId: string): string {
    return `https://www.linkedin.com/feed/update/urn:li:${nativeId}`;
  }

  private underAnotherNumber(address: string): string | null {
    const post = this.postAt(address);

    if (post === undefined) {
      return null;
    }

    const nativeId = `ugcPost:${this.newNumber()}`;
    this.options.unipile.posts.nameAlso(post, nativeId);
    this.posts.set(nativeId, post);

    return this.postAddress(nativeId);
  }

  private postAt(address: string): FakePost | undefined {
    return this.posts.get(linkedinPostId(address) ?? "");
  }

  private inOtherLetters(address: string): string | null {
    switch (this.channel) {
      case "direct":
        return null;
      case "email":
        return address.toUpperCase();
      case "reply": {
        const id = linkedinPostId(address)?.replace(":", "-") ?? "";
        return `https://www.linkedin.com/posts/robin_invoices-${id}-AbCd`;
      }
    }
  }

  private placeOf(address: string): string {
    return this.postAt(address)?.id ?? address.toLowerCase();
  }

  private isSameAddress(left: string, right: string): boolean {
    return linkedinPostId(left) === null
      ? left.toLowerCase() === right.toLowerCase()
      : isSameLinkedinPost(left, right);
  }

  private async moveOn(): Promise<void> {
    const address = this.newAddress();
    this.addresses.push(address);
    await this.edit(address, 0);
  }

  private addressAt(index: number): string {
    return this.addresses[index] ?? this.addresses[0] ?? "";
  }

  private leadAddress() {
    const { address } = this.written;

    switch (this.channel) {
      case "direct":
        return { personKey: address };
      case "email":
        return { editedEmail: address };
      case "reply":
        return {};
    }
  }

  private async newTab(): Promise<Tab> {
    const conversation = await leadMessageService.conversation(this.viewer);
    const opened: Tab = {
      conversation,
      lastPress: null,
      seen: this.written,
      toldMissing: new Set(),
    };
    this.show(opened, conversation);

    return opened;
  }

  private show(to: Tab, conversation: LeadConversationDto): void {
    const missing = conversation.messages
      .filter((message) => isOwn(message) && message.state === "not_found")
      .flatMap(({ pressId, sendTo }) => [
        pressId,
        ...this.copies
          .filter((copy) => !this.isAnswer && this.placeOf(copy.sendTo) === this.placeOf(sendTo))
          .map((copy) => copy.pressId),
      ]);
    missing.forEach((pressId) => this.told.add(pressId));
    to.conversation = conversation;
    to.seen = this.written;
    to.toldMissing = new Set([...to.toldMissing, ...missing]);
  }

  private tabAt(index: number): Tab {
    const found = this.tabs[index];

    if (found === undefined) {
      throw new Error("There are two tabs");
    }

    return found;
  }

  private async open(to: Tab): Promise<void> {
    this.show(to, await leadMessageService.conversation(this.viewer));
  }

  private async see(event: WorldEvent): Promise<void> {
    switch (event.type) {
      case "answer":
      case "bounce":
        await this.happen(event.type, event.isLate);
        break;
      case "check":
        this.show(this.tabAt(event.tab), await leadMessageService.check(this.viewer, this.channel));
        break;
      case "connect again":
        await this.connectAgain();
        break;
      case "delete post":
        this.deletePost();
        break;
      case "deliver again":
        await Promise.all(this.events.slice(0, 2).map(async (told) => this.receive(told)));
        break;
      case "log in again":
        await this.logInAgain();
        break;
      case "mark sent":
        await this.markSent(this.tabAt(event.tab));
        break;
      case "nothing":
        break;
      case "open":
        await this.open(this.tabAt(event.tab));
        break;
      case "write elsewhere":
        this.writeElsewhere(event.count);
        break;
    }
  }

  private async connectAgain(): Promise<void> {
    const { accounts, organization, unipile } = this.options;

    if (this.isAnswer) {
      return;
    }

    const kind = this.channel === "email" ? "email" : "linkedin";
    const before = accounts[kind];
    const { name, user_id } = unipile.accountOf(before);
    unipile.remove(before);
    await repositories.sendingAccount.forgetAccount(before, new Date());
    accounts[kind] = await connectAccount(unipile, organization, kind, { name, user_id });
    unipile.moveTo(accounts[kind], before);
    this.copies
      .filter(({ item }) => "accountId" in item)
      .forEach(({ item }) => Object.assign(item, { accountId: accounts[kind] }));
  }

  private deletePost(): void {
    const id = linkedinPostId(this.written.address);

    if (id !== null) {
      this.options.unipile.posts.remove(id);
    }
  }

  private writeElsewhere(count: number): void {
    const { accounts, unipile } = this.options;
    const post = this.postAt(this.written.address);

    for (let index = 0; index < count; index += 1) {
      if (this.channel === "email") {
        unipile.mailboxes.keepSent(accounts.email, STRANGER);
      } else if (post !== undefined) {
        unipile.posts.addComment({ authorId: "user_other", postId: post.id, text: "+1" });
      }
    }
  }

  private async settle(): Promise<void> {
    await settleBackgroundWork();
    const now = Date.now();
    this.jobs.push(
      ...sentJobs.splice(0).map((job) => ({
        dueAt: now + (jobDelays.get(job) ?? 0) * time.ONE_SECOND,
        job,
      })),
    );
    await this.deliverDueJobs();
  }

  private async deliverDueJobs(): Promise<void> {
    const due = this.jobs.filter(({ dueAt }) => dueAt <= Date.now());
    this.jobs.splice(0, this.jobs.length, ...this.jobs.filter((job) => !due.includes(job)));

    if (due.length > 0) {
      await deliverJobs(due.map(({ job }) => job));
      await this.settle();
    }
  }

  private async edit(address: string, words: Edit["words"]): Promise<void> {
    const subject = SUBJECTS[words];
    const text = TEXTS[words];
    this.written = { address, subject, text };
    const { topSignalId } = await prisma.lead.update({
      data: {
        messages: { [this.channel]: written(text, this.channel === "email" ? subject : null) },
        ...this.leadAddress(),
      },
      where: { id: this.leadId },
    });

    if (topSignalId !== null) {
      await prisma.signal.update({
        data: { url: this.written.address },
        where: { id: topSignalId },
      });
    }
  }

  private async happen(event: "answer" | "bounce", isLate: boolean): Promise<void> {
    const happened = this.eventOf(event);

    if (happened !== null) {
      this.events.unshift(happened);

      if (!isLate) {
        await this.receive(happened);
      }
    }
  }

  private eventOf(event: "answer" | "bounce"): UnipileEvent | null {
    const { accounts, kind, unipile } = this.options;

    if (kind === "request") {
      const { person } = this;
      return person === null || event === "bounce"
        ? null
        : unipile.connect(accounts.linkedin, person);
    }

    if (this.channel === "direct") {
      return this.person === null || event === "bounce"
        ? null
        : unipile.write(accounts.linkedin, this.person, "Tell me more");
    }

    const email = this.lastEmail();

    if (this.channel === "reply" || email === null) {
      return null;
    }

    if (event === "bounce") {
      const bounce = unipile.bounce(email);
      this.bounced.add(email);
      this.bounces.set(bounce, { accountId: accounts.email, email });
      return bounce;
    }

    return unipile.answer(email, { body_plain: "Tell me more" });
  }

  private lastEmail(): FakeEmail | null {
    const emails = this.options.unipile.mailboxes.sent;
    return emails.findLast(({ to }) => this.addresses.includes(to[0]?.email ?? "")) ?? null;
  }

  private async receive(event: UnipileEvent): Promise<void> {
    await this.noteBounce(event);

    try {
      await unipileWebhookService.take(new TextEncoder().encode(event.body));
    } catch (err) {
      if (!(err instanceof UnipileError)) {
        throw err;
      }
    }
  }

  // Huglead looks for a bounced email only among the messages of the connection that reports it.
  private async noteBounce(event: UnipileEvent): Promise<void> {
    const bounce = this.bounces.get(event);

    if (bounce !== undefined) {
      const { accountId: unipileAccountId, email } = bounce;
      const count = await prisma.leadMessage.count({
        where: { direction: "outgoing", leadId: this.leadId, sendingAccount: { unipileAccountId } },
      });

      if (count > 0) {
        this.toldBounced.add(email);
      }
    }
  }

  private async logInAgain(): Promise<void> {
    const { accounts, unipile } = this.options;
    const accountId = this.channel === "email" ? accounts.email : accounts.linkedin;
    await this.receive(unipile.change(accountId, { status: "running" }));
  }

  private showUp({ isDatedNow, which }: ShowUp): void {
    const hidden = this.copies.filter(({ show }) => show !== null);
    const shown = hidden.filter((_copy, index) => which === "all" || which === index);

    for (const copy of shown) {
      copy.show?.(isDatedNow);
      copy.show = null;
    }
  }

  private async noteMissing(): Promise<void> {
    const rows = await this.pressedRows();
    const missing = rows.filter(({ state }) => state === "not_found").map(({ pressId }) => pressId);
    const isThere = ({ item, pressId, show }: Copy) =>
      show === null &&
      missing.includes(pressId) &&
      !this.missing.has(pressId) &&
      !this.bounced.has(item);

    if (this.isAnswer && this.copies.some(isThere)) {
      this.wrong.push("An answer was called missing while its copy was listed");
    }

    this.missing = new Set(missing);
  }

  private async markSent(from: Tab): Promise<void> {
    const attempt = this.rowIn(from);

    if (attempt?.state === "unchecked") {
      const { pressId } = attempt;
      this.show(from, await leadMessageService.markAnswerSent(this.viewer, { pressId }));
    }
  }

  private async pressIn({
    edit,
    isOutdated,
    isRepeated,
    isTwice,
    result,
    tab: index,
    words,
  }: PressStep): Promise<void> {
    const from = this.tabAt(index);

    if (edit !== null && !this.isAnswer) {
      await this.edit(this.addressAt(edit.address), edit.words);
    }

    const repeated = isRepeated ? from.lastPress : null;
    const isRefreshed = repeated === null && (!isOutdated || isLocked(from));

    if (isRefreshed) {
      await this.open(from);
    }

    const rowsBefore = await this.pressedRows();
    const isOffered = isRefreshed && (await this.mayPress(from));
    const seen = { ...from };
    const shown = { from: seen, request: this.requestOf(seen, ANSWERS[words] ?? TEXTS[0]) };
    const press = repeated ?? shown;
    from.lastPress = isLocked(from) ? from.lastPress : press;
    this.press = {
      from: press.from,
      isCurrent: isRefreshed || (await this.isCurrent(press.from.conversation)),
      result,
      sends: 0,
    };
    await this.send(from, press.request, isTwice && result.answer !== "killed" ? 2 : 1);
    const { sends } = this.press;
    this.press = null;

    if (sends > 1) {
      this.wrong.push("One press sent twice");
    }

    if (isOffered && sends === 0 && isDeepStrictEqual(rowsBefore, await this.pressedRows())) {
      this.wrong.push("A press that was offered did nothing, and nothing says why");
    }
  }

  private rowIn({ conversation }: Tab): LeadConversationMessageDto | undefined {
    return conversation.messages.findLast(
      ({ channel, direction, kind }) =>
        channel === this.channel &&
        direction === "outgoing" &&
        kind === (this.isAnswer ? "answer" : this.rowKind),
    );
  }

  private get rowKind(): "first" | "request" {
    return this.options.kind === "request" ? "request" : "first";
  }

  private hasWritten({ conversation }: Tab): boolean {
    return conversation.messages.some(
      ({ channel, direction }) => channel === this.channel && direction === "incoming",
    );
  }

  private async mayPress(from: Tab): Promise<boolean> {
    const { channel, isAnswer, options } = this;
    const kind = channel === "email" ? "email" : "linkedin";
    const { organizationId } = options.organization;
    const [running, lead] = await Promise.all([
      prisma.sendingAccount.count({
        where: { connectedAt: { not: null }, kind, organizationId, status: "running" },
      }),
      prisma.lead.findUniqueOrThrow({ where: { id: this.leadId } }),
    ]);

    if (running === 0) {
      return false;
    }

    if (isAnswer) {
      return !isLocked(from);
    }

    if (this.hasWritten(from) || (lead.sentText !== null && lead.sentChannel === channel)) {
      return false;
    }

    const row = this.rowIn(from);
    const isElsewhere = row !== undefined && !this.isSameAddress(row.sendTo, from.seen.address);

    switch (row?.state) {
      case undefined:
      case "failed":
      case "not_found":
        return true;
      case "bounced":
        return isElsewhere;
      case "sent":
        return isElsewhere && options.kind === "request";
      case "unchecked":
        return isElsewhere && (options.kind === "request" || options.kind === "comment");
      case "received":
      case "sending":
      case "unconfirmed":
        return false;
    }
  }

  private async isDone(last: Tab): Promise<boolean> {
    const row = this.rowIn(last);

    return (
      row?.state === "sent" ||
      (!this.isAnswer && this.hasWritten(last)) ||
      (row?.state === "unchecked" && (await this.mayStayUnclear(row)))
    );
  }

  private async mayStayUnclear(row: LeadConversationMessageDto): Promise<boolean> {
    const { kind, unipile } = this.options;
    const mayListsEnd = unipile.offsets === "honoured" || unipile.countsLists;
    const isUnreadable = kind === "message" && (!mayListsEnd || !this.hasChatAt(row));

    if (isUnreadable || this.isAnswer) {
      return isUnreadable;
    }

    const messages = await repositories.leadMessage.listByLead(this.viewer);
    const stored = messages.find(({ pressId }) => pressId === row.pressId);
    const presses = [row, ...(stored?.lostPresses ?? [])];

    return this.copies.some(
      ({ item, sendTo, text }) =>
        !this.toldBounced.has(item) &&
        presses.some(
          (press) => this.placeOf(sendTo) === this.placeOf(press.sendTo) && text !== press.text,
        ),
    );
  }

  private hasChatAt({ sendTo }: LeadConversationMessageDto): boolean {
    const { linkedin } = this.options.unipile;
    const person = linkedin.personAt(sendTo.slice(sendTo.lastIndexOf("/") + 1));
    return linkedin.accountsThatKnow(person).length > 0;
  }

  private async send(shownIn: Tab, request: SendRequest, times: number): Promise<void> {
    const { promise: killed, resolve } = Promise.withResolvers<undefined>();
    this.kill = () => resolve(undefined);

    try {
      const answers = Promise.all(Array.from({ length: times }, request));
      const answer = await Promise.race([answers.then(([first]) => first), killed]);

      if (answer !== undefined) {
        this.show(shownIn, answer);
      }
    } catch (err) {
      if (!(err instanceof HTTPException)) {
        throw err;
      }

      await this.open(shownIn);
    }
  }

  private async isCurrent(shown: LeadConversationDto): Promise<boolean> {
    const now = await leadMessageService.conversation(this.viewer);
    return isDeepStrictEqual(this.sentIn(now), this.sentIn(shown));
  }

  private sentIn({ messages }: LeadConversationDto): LeadConversationMessageDto[] {
    return messages.filter(
      (message) => isOwn(message) && (!this.isAnswer || message.kind === "answer"),
    );
  }

  private requestOf({ conversation: { messages }, seen }: Tab, text: string): SendRequest {
    const { viewer } = this;
    const { kind } = this.options;
    const onChannel = messages.filter(({ channel }) => channel === this.channel);
    const after = onChannel.find((message) => message.kind === this.rowKind)?.pressId ?? null;
    const { address, subject, text: seenText } = seen;

    switch (kind) {
      case "comment":
        return async () =>
          leadMessageService.postComment(viewer, { address, after, text: seenText });
      case "email":
        return async () =>
          leadMessageService.sendEmail(viewer, { address, after, subject, text: seenText });
      case "email answer":
      case "message answer":
        return async () => leadMessageService.answer(viewer, answerSeen(onChannel, text));
      case "message":
        return async () =>
          leadMessageService.sendMessage(viewer, { address, after, text: seenText });
      case "request":
        return async () => leadMessageService.requestConnection(viewer, { address, after });
    }
  }

  private async answer(request: Request): Promise<Response> {
    const { unipile } = this.options;
    const isSend = request.method === "POST" && SEND_CALL.test(new URL(request.url).pathname);

    if (!isSend) {
      return this.isLookFailing
        ? errorAnswer({
            status: httpStatus.SERVICE_UNAVAILABLE,
            type: "provider/service_unavailable",
          })
        : unipile.app.fetch(request);
    }

    if (this.press === null) {
      if (this.tabs.length > 0) {
        this.wrong.push("Something was sent without a press");
      }

      return unipile.app.fetch(request);
    }

    this.press.sends += 1;
    return this.answerSend(request, this.press);
  }

  private async answerSend(request: Request, press: Press): Promise<Response> {
    const { answer, copy } = press.result;
    let response: Response | null = null;

    if (copy !== "none") {
      const before = this.provided();
      response = await this.options.unipile.app.fetch(request);

      if (this.provided() > before) {
        await this.keepCopy(press, copy === "late");
      } else if (!response.ok) {
        return response;
      }
    }

    switch (answer) {
      case "accepted":
        return response ?? errorAnswer(REFUSALS.refused);
      case "accepted without id":
        return this.withoutIds(response);
      case "cut off":
        throw new TypeError("fetch failed");
      case "killed":
        this.kill?.();
        return Promise.withResolvers<Response>().promise;
      case "gone":
      case "refused":
      case "signed out":
      case "too many calls":
        return errorAnswer(REFUSALS[answer]);
      case "server error":
      case "too many sends":
        return errorAnswer(UNCLEAR[answer]);
    }
  }

  private async withoutIds(response: Response | null): Promise<Response> {
    const body: unknown = await response?.json();
    return Response.json(
      { ...(typeof body === "object" ? body : null), id: "", message_id: null },
      { status: response?.status },
    );
  }

  private provided(): number {
    const { linkedin, mailboxes, posts } = this.options.unipile;

    switch (this.options.kind) {
      case "comment":
        return posts.comments.length;
      case "email":
      case "email answer":
        return mailboxes.sent.length;
      case "message":
      case "message answer":
        return linkedin.messages.length;
      case "request":
        return linkedin.requests.length;
    }
  }

  private lastProvided(): Provided {
    const { linkedin, mailboxes, posts } = this.options.unipile;
    const lists: Readonly<Record<SendKind, readonly Provided[]>> = {
      comment: posts.comments,
      email: mailboxes.sent,
      "email answer": mailboxes.sent,
      message: linkedin.messages,
      "message answer": linkedin.messages,
      request: linkedin.requests.map(({ personId: id }) => ({ id })),
    };

    return lists[this.options.kind].at(-1) ?? { id: "" };
  }

  private hide(): ShowCopy | null {
    const { linkedin, mailboxes, posts } = this.options.unipile;

    switch (this.options.kind) {
      case "comment":
        return hideLast(posts.comments, "createdAt");
      case "email":
      case "email answer":
        return hideLast(mailboxes.sent, "date");
      case "message":
      case "message answer":
        return hideLast(linkedin.messages, "timestamp");
      case "request":
        return null;
    }
  }

  private async keepCopy(press: Press, isLate: boolean): Promise<void> {
    const rows = await prisma.leadMessage.findMany({ where: { leadId: this.leadId } });
    const row = rows.find(({ state }) => state === "sending");

    if (row === undefined) {
      this.wrong.push("Something was sent that no press claimed");
      return;
    }

    const { pressId, sendTo, text } = row;
    const earlier = this.copies.filter(
      (copy) => this.placeOf(copy.sendTo) === this.placeOf(sendTo) && !this.bounced.has(copy.item),
    );

    if (this.isAnswer && !this.knowsEach(earlier, rows, press, text)) {
      this.wrong.push("An answer went out again, and nobody was told of all its copies");
    }

    for (const copy of this.isAnswer ? [] : earlier) {
      const before =
        rows.find((one) => one.unipileMessageId === copy.item.id) ??
        rows.find((one) => one.pressId === copy.pressId);

      const isUnderAnotherNumber = !this.isSameAddress(copy.sendTo, sendTo);

      if (!this.isKnown(copy, before, press) && !(isUnderAnotherNumber && copy.show !== null)) {
        this.wrong.push(
          `A second copy went out while the first one was ${before?.state ?? "replaced"}` +
            (copy.show === null ? "" : " and not listed yet"),
        );
      }
    }

    const item = this.lastProvided();
    this.copies.push({ item, pressId, sendTo, show: isLate ? this.hide() : null, text });
  }

  private knowsEach(
    earlier: readonly Copy[],
    rows: ReadonlyArray<Pick<LeadMessage, "pressId" | "text" | "unipileMessageId">>,
    { from, isCurrent }: Press,
    text: string,
  ): boolean {
    const copies = earlier.filter((copy) => copy.text === text);
    // Copies of the same words look alike. A press that took the copy of a missing one before it
    // left its own in exchange, so the member knows of one that is sent and one that is missing.
    const askedAbout = ({ pressId }: Copy): string => {
      const taken = rows.find((row) => row.pressId === pressId)?.unipileMessageId;
      return copies.find(({ item }) => item.id === taken)?.pressId ?? pressId;
    };
    const isToldMissing = (copy: Copy) =>
      copy.show !== null &&
      (from.toldMissing.has(askedAbout(copy)) || (isCurrent && this.told.has(askedAbout(copy))));
    const shown = from.conversation.messages.filter(isSettled).map(({ pressId }) => pressId);
    const told = rows.filter(
      (row) =>
        row.text === text &&
        shown.includes(row.pressId) &&
        copies.some(
          ({ item, pressId }) => item.id === row.unipileMessageId || pressId === row.pressId,
        ),
    );

    return copies.filter((copy) => !isToldMissing(copy)).length <= told.length;
  }

  private isKnown(
    { pressId, show }: Copy,
    row: Pick<LeadMessage, "pressId" | "state"> | undefined,
    { from, isCurrent }: Press,
  ): boolean {
    if (row !== undefined && isSettled(row)) {
      return from.conversation.messages.some(
        (message) => message.pressId === row.pressId && isSettled(message),
      );
    }

    return (
      show !== null &&
      (row === undefined || row.state === "not_found") &&
      (from.toldMissing.has(pressId) || (isCurrent && this.told.has(pressId)))
    );
  }
}
