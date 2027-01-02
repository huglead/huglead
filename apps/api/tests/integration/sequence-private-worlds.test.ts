import { prisma, type SequenceStepType } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { sequenceProblems, updateStep } from "@huglead/shared/sequence";
import fc from "fast-check";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../../src/env.js";
import { leadMessageService, unipileWebhookService } from "../../src/services/index.js";
import type { FakeEmail } from "../helpers/fake-mailboxes.js";
import type { UnipileEvent } from "../helpers/fake-unipile.js";
import { SUBJECT, TEXT } from "../helpers/lead-email.js";
import { DIRECT_TEXT, seenMessage } from "../helpers/lead-linkedin.js";
import { connectAccount } from "../helpers/send-world.js";
import { freshEmail, isStored, reconnect, viewerOf } from "../helpers/sequence-incoming.js";
import { addStep, RIGHT_AWAY, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  openTextWorld,
  type TextLead,
  type TextWorld,
  unlessSequenceSends,
} from "../helpers/sequence-texts.js";
import {
  closeSequenceWorld,
  SEQUENCE_FLAGS,
  startSequence,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const RUNS = 20;

const NO_VALUES = {
  company: null,
  first_name: "Odalys",
  job_title: null,
  last_name: "Renner",
  sender_name: "Ada Lovelace",
};

const stepArbitrary = fc.record({
  isLater: fc.boolean(),
  type: fc.constantFrom<SequenceStepType>(
    "comment",
    "connect",
    "email",
    "email",
    "email",
    "follow",
    "followup",
    "like",
    "message",
    "visit",
  ),
});

type StepSeed = typeof stepArbitrary extends fc.Arbitrary<infer T> ? T : never;

const turns = [
  "accepted",
  "account.email",
  "account.email",
  "account.linkedin",
  "editedEmail.lead",
  "editedEmail.stranger",
  "editedLinkedinUrl.lead",
  "editedLinkedinUrl.stranger",
  "flag on",
  "sender.ada",
  "status.ready",
  "switch.paused",
  "switch.running",
] as const;

const ends = [
  "campaign gone",
  "flag off",
  "hand.email",
  "hand.message",
  "sender.ben",
  "status.hidden",
  "status.rejected",
  "status.won",
] as const;

type Change = (typeof ends)[number] | (typeof turns)[number];

const arrivalArbitrary = fc.record({
  from: fc.constantFrom("lead", "lead", "lead", "stranger"),
  how: fc.constantFrom("answer", "answer", "chat", "chat", "fresh", "fresh", "private thread"),
  meanwhile: fc.oneof(
    { arbitrary: fc.constant(null), weight: 3 },
    { arbitrary: fc.constantFrom(...turns, ...ends, ...ends), weight: 1 },
  ),
  to: fc.constantFrom("ada", "ada", "ada", "ada", "ben"),
});

type Arrival = typeof arrivalArbitrary extends fc.Arbitrary<infer T> ? T : never;
type Member = Arrival["to"];
type Who = Arrival["from"];

const hoursArbitrary = fc.constantFrom(1, 3, 26, 60);

const HOURS_TO_FINISH = 250;

const worldArbitrary = fc.record({
  end: fc.option(fc.constantFrom(...ends, HOURS_TO_FINISH), { freq: 2 }),
  isConnected: fc.boolean(),
  last: fc.array(arrivalArbitrary, { maxLength: 6, minLength: 4 }),
  steps: fc.array(stepArbitrary, { maxLength: 5, minLength: 2 }),
  story: fc.array(
    fc.oneof(
      { arbitrary: hoursArbitrary, weight: 4 },
      { arbitrary: fc.constantFrom(...turns), weight: 4 },
      { arbitrary: arrivalArbitrary, weight: 1 },
    ),
    { maxLength: 6 },
  ),
});

type World = typeof worldArbitrary extends fc.Arbitrary<infer T> ? T : never;

const HAND_MAIL_BEFORE_NEW_ACCOUNT: World = {
  end: "hand.email",
  isConnected: true,
  last: [
    { from: "lead", how: "chat", meanwhile: "account.email", to: "ada" },
    { from: "lead", how: "answer", meanwhile: null, to: "ada" },
  ],
  steps: [{ isLater: false, type: "visit" }],
  story: [],
};

const SEQUENCE_MAIL_BEFORE_NEW_ACCOUNT: World = {
  end: "flag off",
  isConnected: true,
  last: [{ from: "lead", how: "answer", meanwhile: null, to: "ada" }],
  steps: [{ isLater: false, type: "email" }],
  story: ["account.email"],
};

function sequenceOf(seeds: readonly StepSeed[]): SequenceStep[] {
  const all = [...seeds, { isLater: true, type: "visit" as const }];

  return all.reduce<SequenceStep[]>((steps, { isLater, type }) => {
    const added = addStep(steps, type, { wait: isLater ? waitOf(1) : RIGHT_AWAY });
    const isSplit = added.steps.some((step) => step.id === added.id && "within" in step);
    const longer = isSplit ? updateStep(added.steps, added.id, { within: 1 }) : added.steps;

    return sequenceProblems(longer, NO_VALUES).length > 0 ? steps : longer;
  }, []);
}

interface Contact {
  accountId: string;
  at: number;
  to: string;
  what: "act" | "email" | "invitation" | "message";
}

interface Seen extends Contact {
  isByHand: boolean;
  item: object;
}

class PrivacyStory {
  private readonly accounts: Record<Member, { email: string; linkedin: string }>;

  private emailOf: Who = "lead";

  private isByHand = false;

  private isOn = true;

  private readonly mails: Array<Contact & { isByHand: boolean; sent: FakeEmail }> = [];

  private readonly owners = new Map<string, Member>();

  private profileOf: Who = "lead";

  private readonly reached: Array<{ member: Member; to: string }> = [];

  private readonly seen = new Set<object>();

  private sender: Member = "ada";

  private readonly stranger: TextLead;

  private readonly texts: Contact[] = [];

  private readonly to: TextLead;

  private words = 0;

  private world: TextWorld;

  public constructor(
    world: TextWorld,
    {
      ben,
      stranger,
      to,
    }: { ben: PrivacyStory["accounts"]["ben"]; stranger: TextLead; to: TextLead },
  ) {
    this.accounts = { ada: { email: world.mailboxId, linkedin: world.accountId }, ben };
    this.stranger = stranger;
    this.to = to;
    this.world = world;
    this.ownAccounts();
  }

  public async pass(hours: number): Promise<void> {
    const every = Math.min(Math.ceil(hours / 6) * time.THIRTY_MINUTES, 6 * time.ONE_HOUR);
    await this.world.clock.pass(hours * time.ONE_HOUR, every);
    await this.note();
  }

  public async change(change: Change): Promise<void> {
    await this.apply(change);
    await this.world.clock.deliverDue();
    await this.note();
  }

  public async arrive(arrival: Arrival): Promise<void> {
    const word = `private-word-${String((this.words += 1))}-`;
    const event = this.eventOf(arrival, word);

    if (event === null) {
      return;
    }

    const before = await this.verdictOn(arrival);
    await this.take(event);

    if (arrival.meanwhile !== null) {
      await this.apply(arrival.meanwhile);
      await this.note();
    }

    const isStillReached = (await this.verdictOn(arrival)) !== "private";
    await this.world.clock.deliverDue();
    const isKept = await isStored(word);

    if (arrival.meanwhile === null) {
      expect({ ...arrival, isKept }).toEqual({ ...arrival, isKept: before !== "private" });
    } else {
      const mayBeKept = before === "answer" || (before === "reached" && isStillReached);
      expect({ ...arrival, isLeaked: isKept && !mayBeKept }).toEqual({
        ...arrival,
        isLeaked: false,
      });
    }

    await this.note();
  }

  private async apply(change: Change): Promise<void> {
    const [what, value] = change.split(".");
    const { campaign, unipile } = this.world;
    const { campaignId } = campaign;
    const { id } = this.to.lead;

    switch (what) {
      case "accepted":
        await this.take(unipile.connect(this.accounts.ada.linkedin, this.to.person));
        break;
      case "account":
        this.world = await reconnect(this.world, value === "email" ? "email" : "linkedin");
        this.accounts.ada = { email: this.world.mailboxId, linkedin: this.world.accountId };
        this.ownAccounts();
        break;
      case "campaign gone":
        await prisma.campaign.deleteMany({ where: { id: campaignId } });
        break;
      case "editedEmail":
        this.emailOf = value === "lead" ? "lead" : "stranger";
        await prisma.lead.updateMany({
          where: { id },
          data: { editedEmail: this.personOf(this.emailOf).email },
        });
        break;
      case "editedLinkedinUrl":
        this.profileOf = value === "lead" ? "lead" : "stranger";
        await prisma.lead.updateMany({
          where: { id },
          data: { editedLinkedinUrl: this.personOf(this.profileOf).address },
        });
        break;
      case "flag off":
      case "flag on":
        this.isOn = what === "flag on";
        env.FEATURE_FLAGS_ON = this.isOn ? SEQUENCE_FLAGS : ["send-from-huglead"];
        break;
      case "hand":
        await this.writeByHand(value === "email" ? "email" : "message");
        break;
      case "sender": {
        this.sender = value === "ben" ? "ben" : "ada";
        const { admin, member } = this.world.organization;
        const senderId = (this.sender === "ben" ? member : admin).id;
        await prisma.campaignSequence.updateMany({ where: { campaignId }, data: { senderId } });
        break;
      }
      case "status":
        await prisma.$executeRaw`UPDATE "lead" SET "status" = ${value} WHERE "id" = ${id}`;
        break;
      default:
        await this.hold(value === "paused" ? "paused" : "running");
    }
  }

  private async take({ body }: UnipileEvent): Promise<void> {
    await unipileWebhookService.take(new TextEncoder().encode(body));
  }

  private personOf(who: Who): TextLead {
    return who === "lead" ? this.to : this.stranger;
  }

  private ownAccounts(): void {
    for (const member of ["ada", "ben"] as const) {
      Object.values(this.accounts[member]).forEach((id) => this.owners.set(id, member));
    }
  }

  private eventOf({ from, how, to }: Arrival, word: string): UnipileEvent | null {
    const { unipile } = this.world;
    const { email, linkedin } = this.accounts[to];
    const person = this.personOf(from);

    switch (how) {
      case "answer": {
        const mail = this.mailToAnswer({ from, to });
        return mail === undefined ? null : unipile.answer(mail.sent, { body_plain: word });
      }
      case "chat":
        return unipile.write(linkedin, person.person, word);
      case "fresh":
        return freshEmail(this.world, person, { body_plain: word }, email);
      case "private thread": {
        const sent = unipile.mailboxes.keepSent(email, person.email);
        this.seen.add(sent);
        return unipile.answer(sent, { body_plain: word });
      }
    }
  }

  private mailToAnswer({ from, to }: Pick<Arrival, "from" | "to">) {
    return this.mails.findLast(
      (mail) =>
        mail.to === this.personOf(from).email && mail.sent.accountId === this.accounts[to].email,
    );
  }

  private isFromMailbox(mail: PrivacyStory["mails"][number] | undefined, to: Member): boolean {
    return (
      mail !== undefined &&
      (mail.isByHand || this.sender === to || mail.accountId === this.accounts[to].email)
    );
  }

  private async verdictOn({ from, how, to }: Arrival): Promise<"answer" | "private" | "reached"> {
    const { email, person } = this.personOf(from);
    const lead = await prisma.lead.findUnique({ where: { id: this.to.lead.id } });

    if (lead === null || how === "private thread") {
      return "private";
    }

    const isAnswer =
      how === "answer"
        ? this.isFromMailbox(this.mailToAnswer({ from, to }), to)
        : how === "chat" &&
          this.texts.some(
            ({ accountId, to: reader, what }) =>
              accountId === this.accounts[to].linkedin &&
              reader === person.id &&
              (what === "message" || this.profileOf === from),
          );

    if (isAnswer) {
      return "answer";
    }

    const isTheirs = how === "answer" || (how === "chat" ? this.profileOf : this.emailOf) === from;
    const sender = how === "chat" ? person.id : email;
    const isReached = this.reached.some((one) => one.member === to && one.to === sender);

    return isTheirs && isReached && (await this.isLive(to, lead.status)) ? "reached" : "private";
  }

  private async isLive(member: Member, status: string): Promise<boolean> {
    const place = await prisma.sequenceLead.findUnique({ where: { leadId: this.to.lead.id } });

    return (
      this.isOn &&
      !this.isByHand &&
      this.sender === member &&
      place !== null &&
      place.stepId !== null &&
      (status === "ready" || status === "contacted")
    );
  }

  private async hold(status: "paused" | "running"): Promise<void> {
    const { campaignId } = this.world.campaign;
    const sequence = await prisma.campaignSequence.findUnique({ where: { campaignId } });

    if (sequence !== null && this.isOn && this.sender === "ada") {
      await switchSequence(this.world, status);
    }
  }

  private async writeByHand(channel: "email" | "message"): Promise<void> {
    const { address } = this.personOf(this.profileOf);
    const viewer = viewerOf(this.world, this.to);

    if ((await prisma.lead.findUnique({ where: { id: viewer.leadId } })) === null) {
      return;
    }

    await unlessSequenceSends(async () =>
      channel === "email"
        ? leadMessageService.sendEmail(viewer, {
            address: this.personOf(this.emailOf).email,
            after: null,
            subject: SUBJECT,
            text: TEXT,
          })
        : leadMessageService.sendMessage(viewer, seenMessage({ address })),
    );
  }

  private seenAtUnipile(): Seen[] {
    const { linkedin, mailboxes, posts } = this.world.unipile;
    const people = [this.to, this.stranger].map(({ person }) => person);
    const acts = [...linkedin.follows, ...linkedin.visits].map((item) => ({
      ...item,
      item,
      to: item.personId,
      what: "act" as const,
    }));
    const likes = posts.likes.map((item) => ({
      ...item,
      item,
      to: posts.authorOf(item.postId),
      what: "act" as const,
    }));
    const comments = posts.comments.map((item) => ({
      accountId: this.accountOfUser(item.authorId),
      at: Date.parse(item.createdAt),
      item,
      to: posts.authorOf(item.postId),
      what: "act" as const,
    }));
    const invitations = linkedin.requests.map((item) => ({
      ...item,
      item,
      to: item.personId,
      what: "invitation" as const,
    }));
    const messages = people.flatMap((person) =>
      linkedin.messagesTo(person).map((item) => ({
        ...item,
        at: Date.parse(item.timestamp),
        item,
        to: person.id,
        what: "message" as const,
      })),
    );
    const mails = mailboxes.sent.map((item) => ({
      accountId: item.accountId,
      at: Date.parse(item.date),
      item,
      text: item.plain_text,
      to: item.to[0]?.email ?? "",
      what: "email" as const,
    }));

    return [...acts, ...likes, ...comments, ...invitations, ...messages, ...mails]
      .filter(({ item }) => !this.seen.has(item))
      .map((one) => ({
        ...one,
        isByHand: "text" in one && (one.text === TEXT || one.text === DIRECT_TEXT),
      }))
      .toSorted((one, other) => one.at - other.at);
  }

  private accountOfUser(userId: string): string {
    const accounts = [...this.world.unipile.accounts.values()];
    return accounts.find(({ user_id: id }) => id === userId)?.id ?? "";
  }

  private async note(): Promise<void> {
    for (const { accountId, at, isByHand, item, to, what } of this.seenAtUnipile()) {
      const member = this.owners.get(accountId);
      const contact = { accountId, at, to, what };
      this.seen.add(item);

      if (member === undefined) {
        throw new Error(`Nobody has the account ${accountId}`);
      }

      if (what === "email") {
        const sent = this.world.unipile.mailboxes.sent.find((one) => one === item);
        this.mails.push(...(sent === undefined ? [] : [{ ...contact, isByHand, sent }]));
      } else if (what !== "act") {
        this.texts.push(contact);
      }

      if (isByHand) {
        this.isByHand = true;
      } else {
        const isFirst = !this.reached.some((one) => one.member === member);
        const behind = this.personOf(this.profileOf).person.id;
        this.reached.push(
          { member, to },
          ...(what === "email" && isFirst ? [{ member, to: behind }] : []),
        );
      }
    }
  }
}

async function openStory(isConnected: boolean, steps: readonly StepSeed[]): Promise<PrivacyStory> {
  const world = await openTextWorld();
  const { organization, unipile } = world;
  const { member } = organization;
  const distance = isConnected ? "FIRST_DEGREE" : "SECOND_DEGREE";
  const to = await bringTextLead(world, { distance });
  const stranger = await bringTextLead(world, { distance });
  await prisma.lead.delete({ where: { id: stranger.lead.id } });
  const messages = {
    direct: { subject: null, templateVersion: 1, text: DIRECT_TEXT },
    email: { subject: SUBJECT, templateVersion: 1, text: TEXT },
  };
  await prisma.lead.update({ where: { id: to.lead.id }, data: { messages } });
  await prisma.user.update({ where: { id: member.id }, data: { name: "Ben Franklin" } });
  const ben = {
    email: await connectAccount(unipile, { ...organization, member }, "email", {
      name: "ben@example.com",
    }),
    linkedin: await connectAccount(unipile, { ...organization, member }, "linkedin"),
  };
  const story = new PrivacyStory(world, { ben, stranger, to });
  await startSequence(world, sequenceOf(steps));

  return story;
}

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("what people write to a member, whatever happens around it (integration)", () => {
  it("is only kept as an answer to our text, or from whom their live sequence reached", async () => {
    await fc.assert(
      fc.asyncProperty(worldArbitrary, async ({ end, isConnected, last, steps, story: before }) => {
        await closeSequenceWorld();
        const story = await openStory(isConnected, steps);
        await story.pass(1);

        for (const event of [...before, ...(end === null ? [] : [end]), ...last]) {
          vi.setSystemTime(Date.now() + time.ONE_SECOND);

          if (typeof event === "number") {
            await story.pass(event);
          } else if (typeof event === "string") {
            await story.change(event);
          } else {
            await story.arrive(event);
          }
        }
      }),
      {
        endOnFailure: true,
        examples: [[HAND_MAIL_BEFORE_NEW_ACCOUNT], [SEQUENCE_MAIL_BEFORE_NEW_ACCOUNT]],
        numRuns: RUNS,
      },
    );
  }, 300_000);
});
