import { type LeadMessage, type MessageChannel, prisma } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import type { LeadConversationDto, LeadConversationMessageDto } from "@huglead/shared/dtos";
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
import type { FakeUnipile, UnipileEvent } from "./fake-unipile.js";
import { routeOrigin } from "./fetch-routes.js";
import { answerSeen, seedReadyLead } from "./lead-email.js";
import type { OrganizationRoster } from "./organization-roster.js";
import { UNIPILE_ORIGIN } from "./sending.js";

const TEXTS = ["Does Thursday work?", "Or would Friday suit you?"] as const;
const SUBJECTS = ["Your invoicing question", "Late invoices"] as const;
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
  address: fc.constantFrom(0, 1, 2, 2),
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
  words: fc.constantFrom(0, 1),
});

type PressStep = typeof pressArbitrary extends fc.Arbitrary<infer T> ? T : never;

const eventArbitrary = fc.oneof(
  { arbitrary: fc.record({ type: fc.constant("nothing") }), weight: 6 },
  { arbitrary: fc.record({ type: fc.constant("log in again") }), weight: 2 },
  { arbitrary: fc.record({ isLate: rarely, type: fc.constant("bounce") }), weight: 2 },
  fc.record({ isLate: rarely, type: fc.constant("answer") }),
  fc.record({ tab, type: fc.constantFrom("check", "mark sent", "open") }),
  fc.record({ type: fc.constant("deliver again") }),
);

type WorldEvent = typeof eventArbitrary extends fc.Arbitrary<infer T> ? T : never;

const stepArbitrary = fc.record({
  event: eventArbitrary,
  isLookFailing: rarely,
  isShownUp: fc.constantFrom(false, false, true),
  minutes: fc.constantFrom(1, 5, 20, 20),
  press: pressArbitrary,
});

export type SendStep = typeof stepArbitrary extends fc.Arbitrary<infer T> ? T : never;

export const sendStepsArbitrary = fc.array(stepArbitrary, { maxLength: 7, minLength: 5 });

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

interface Copy {
  item: Provided;
  pressId: string;
  sendTo: string;
  show: (() => void) | null;
  text: string;
}

interface Press {
  from: Tab;
  isCurrent: boolean;
  result: SendResult;
}

interface SendWorldOptions {
  accounts: Readonly<Record<"email" | "linkedin", string>>;
  kind: SendKind;
  organization: OrganizationRoster;
  unipile: FakeUnipile;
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

function hideLast<T extends object>(list: T[], dateOf: (item: T) => string): () => void {
  const hidden = list.splice(-1);

  return () => {
    list.push(...hidden);
    list.sort((left, right) => dateOf(left).localeCompare(dateOf(right)));
  };
}

export class SendWorld {
  private readonly bounced = new Set<object>();

  private readonly copies: Copy[] = [];

  private readonly events: UnipileEvent[] = [];

  private readonly jobs: Array<{ dueAt: number; job: EngineMessage }> = [];

  private readonly options: SendWorldOptions;

  private readonly told = new Set<string>();

  private readonly wrong: string[] = [];

  private addresses: string[] = [];

  private isLookFailing = false;

  private kill: (() => void) | null = null;

  private leadId = "";

  private person: FakePerson | null = null;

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

    if (step.isShownUp) {
      this.showUp();
    }

    this.isLookFailing = step.isLookFailing;
    await this.deliverDueJobs();
    await this.see(step.event);
    await this.pressIn(step.press);
    this.isLookFailing = false;
    await this.settle();

    return this.wrong;
  }

  private get isAnswer(): boolean {
    return this.options.kind === "email answer" || this.options.kind === "message answer";
  }

  private get channel(): MessageChannel {
    return CHANNELS[this.options.kind];
  }

  private get viewer() {
    const { member, organizationId } = this.options.organization;
    return { leadId: this.leadId, organizationId, userId: member.id };
  }

  private async start(): Promise<void> {
    const { kind, organization, unipile } = this.options;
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
      this.addresses = [`t-${key}@example.com`, `T-${key}@Example.com`, `r-${key}@example.com`];
    } else if (this.channel === "reply") {
      const numbers = [0, 1].map(() => String(Math.floor(Math.random() * 1e15) + 7e18));
      numbers.forEach((number) => unipile.posts.publish(`activity:${number}`));
      this.addresses = numbers.map(
        (number) => `https://www.linkedin.com/feed/update/urn:li:activity:${number}`,
      );
    } else {
      const distance = kind === "request" ? "SECOND_DEGREE" : "FIRST_DEGREE";
      const people = [0, 1].map((index) =>
        unipile.linkedin.join(`p${String(index)}-${key}`, { distance }),
      );
      this.person = people[0] ?? null;
      this.addresses = people.map(({ slug }) => `https://linkedin.com/in/${slug}`);
    }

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
  }

  private async openConversation(): Promise<void> {
    const { address, subject, text } = this.written;
    const seen = { address, after: null, text };
    await (this.channel === "email"
      ? leadMessageService.sendEmail(this.viewer, { ...seen, subject })
      : leadMessageService.sendMessage(this.viewer, seen));
    await this.settle();
    this.copies.length = 0;
    await this.happen("answer", false);
    await this.settle();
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
      .map(({ pressId }) => pressId);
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

  private async edit({ address, words }: Edit): Promise<void> {
    const subject = SUBJECTS[words] ?? SUBJECTS[0];
    const text = TEXTS[words] ?? TEXTS[0];
    this.written = { address: this.addressAt(address), subject, text };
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
      this.bounced.add(email);
      return unipile.bounce(email);
    }

    return unipile.answer(email, { body_plain: "Tell me more" });
  }

  private lastEmail(): FakeEmail | null {
    const emails = this.options.unipile.mailboxes.sent;
    return emails.findLast(({ to }) => this.addresses.includes(to[0]?.email ?? "")) ?? null;
  }

  private async receive({ body }: UnipileEvent): Promise<void> {
    try {
      await unipileWebhookService.take(new TextEncoder().encode(body));
    } catch (err) {
      if (!(err instanceof UnipileError)) {
        throw err;
      }
    }
  }

  private async logInAgain(): Promise<void> {
    const { accounts, unipile } = this.options;
    const accountId = this.channel === "email" ? accounts.email : accounts.linkedin;
    await this.receive(unipile.change(accountId, { status: "running" }));
  }

  private showUp(): void {
    for (const copy of this.copies) {
      copy.show?.();
      copy.show = null;
    }
  }

  private async markSent(from: Tab): Promise<void> {
    const attempt = from.conversation.messages.findLast(isOwn);

    if (this.isAnswer && attempt?.state === "unchecked") {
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
      await this.edit(edit);
    }

    const repeated = isRepeated ? from.lastPress : null;
    const isRefreshed = repeated === null && (!isOutdated || isLocked(from));

    if (isRefreshed) {
      await this.open(from);
    }

    const seen = { ...from };
    const shown = { from: seen, request: this.requestOf(seen, TEXTS[words] ?? TEXTS[0]) };
    const press = repeated ?? shown;
    from.lastPress = isLocked(from) ? from.lastPress : press;
    this.press = {
      from: press.from,
      isCurrent: isRefreshed || (await this.isCurrent(press.from.conversation)),
      result,
    };
    await this.send(from, press.request, isTwice && result.answer !== "killed" ? 2 : 1);
    this.press = null;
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
    const rowKind = kind === "request" ? "request" : "first";
    const after = onChannel.find((message) => message.kind === rowKind)?.pressId ?? null;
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
      return unipile.app.fetch(request);
    }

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

  private hide(): (() => void) | null {
    const { linkedin, mailboxes, posts } = this.options.unipile;

    switch (this.options.kind) {
      case "comment":
        return hideLast(posts.comments, ({ createdAt }) => createdAt);
      case "email":
      case "email answer":
        return hideLast(mailboxes.sent, ({ date }) => date);
      case "message":
      case "message answer":
        return hideLast(linkedin.messages, ({ timestamp }) => timestamp);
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
      (copy) =>
        copy.sendTo.toLowerCase() === sendTo.toLowerCase() &&
        (!this.isAnswer || copy.text === text) &&
        !this.bounced.has(copy.item),
    );

    for (const copy of earlier) {
      const before =
        rows.find((one) => one.unipileMessageId === copy.item.id) ??
        rows.find((one) => one.pressId === copy.pressId);

      if (!this.isKnown(copy, before, press)) {
        this.wrong.push(
          `A second copy went out while the first one was ${before?.state ?? "replaced"}` +
            (copy.show === null ? "" : " and not listed yet"),
        );
      }
    }

    const item = this.lastProvided();
    this.copies.push({ item, pressId, sendTo, show: isLate ? this.hide() : null, text });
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
