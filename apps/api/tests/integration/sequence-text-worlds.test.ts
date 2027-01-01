import { prisma, repositories, type SequenceStepType } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import {
  isSplitStep,
  ROOT_LINE,
  sequenceLimits,
  sequenceProblems,
  updateStep,
  walkSequence,
} from "@huglead/shared/sequence";
import fc from "fast-check";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { leadMessageService } from "../../src/services/index.js";
import { SUBJECT, TEXT } from "../helpers/lead-email.js";
import { writeFresh } from "../helpers/sequence-incoming.js";
import { expectEverybodyCountedOnce } from "../helpers/sequence-people.js";
import { addStep, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  emailsTo,
  lastEmailTo,
  openTextWorld,
  ownText,
  replyByEmail,
  replyInChat,
  textsTo,
  unlessSequenceSends,
  type SentText,
  type TextLead,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import { actsOn, closeSequenceWorld, placeOf, startSequence } from "../helpers/sequence-world.js";
import { saying } from "../helpers/step-writer.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadMessage, leadStep } = repositories;

const RUNS = 12;
const DAYS_TO_FINISH = 20;
const NO_VALUES = {
  company: null,
  first_name: "Odalys",
  job_title: null,
  last_name: "Renner",
  sender_name: "Ada Lovelace",
};

/** Some that repeat each other, and some that miss a detail about the lead. */
const OWN_TEXTS = [
  "How do you invoice?",
  " how do you INVOICE? ",
  "Hi {first_name}, how do you invoice?",
  "Hi {first_name}, how is {company}?",
  "Hi {job_title|there}, {sender_name} here.",
];

const WRITTEN_TEXTS = [...OWN_TEXTS, "Hi [name]", "", "x".repeat(2001), "See https://bad.example"];

/** A variable that nobody filled, or that was filled with nothing. */
const GAP = /[{}[\]]| [,.?]/u;

const stepArbitrary = fc.record({
  isAside: fc.boolean(),
  own: fc.option(fc.constantFrom(...OWN_TEXTS), { freq: 3 }),
  type: fc.constantFrom<SequenceStepType>(
    "comment",
    "email",
    "email",
    "followup",
    "followup",
    "like",
    "message",
    "message",
    "visit",
  ),
});

type StepSeed = typeof stepArbitrary extends fc.Arbitrary<infer T> ? T : never;

const eventArbitrary = fc.record({
  hours: fc.constantFrom(1, 7, 26, 50),
  moment: fc.oneof(
    { arbitrary: fc.constant("after the claim" as const), weight: 3 },
    fc.constantFrom("now", "before the claim", "during the call"),
  ),
  what: fc.oneof(
    { arbitrary: fc.constantFrom("chat", "email"), weight: 4 },
    fc.constantFrom("bounce", "by hand", "lost answer", "machine"),
  ),
});

type LeadEvent = typeof eventArbitrary extends fc.Arbitrary<infer T> ? T : never;

const worldArbitrary = fc.record({
  events: fc.array(eventArbitrary, { maxLength: 4, minLength: 1 }),
  steps: fc.array(stepArbitrary, { maxLength: 7, minLength: 3 }),
  written: fc.array(fc.option(fc.constantFrom(...WRITTEN_TEXTS)), { maxLength: 8 }),
});

/** Adds each step on the line of the last step with two ways, or on the main line. */
function sequenceOf(seeds: readonly StepSeed[]): SequenceStep[] {
  let line = ROOT_LINE;

  return seeds.reduce<SequenceStep[]>((steps, { isAside, own, type }) => {
    const added = addStep(steps, type, { line: isAside ? line : ROOT_LINE });
    const isSplit = walkSequence(added.steps).some(
      ({ step }) => step.id === added.id && isSplitStep(step),
    );
    const timed = isSplit ? updateStep(added.steps, added.id, { within: 1 }) : added.steps;
    const worded =
      own === null || type === "like" || type === "visit" ? timed : ownText(timed, added.id, own);

    if (sequenceProblems(worded, NO_VALUES).length > 0) {
      return steps;
    }

    line = isSplit ? added.id : line;
    return worded;
  }, stepsRightAway("connect"));
}

function idsUnder(steps: readonly SequenceStep[], id: string): string[] {
  const answered = walkSequence(steps).find(({ step }) => step.id === id)?.step;

  return answered !== undefined && isSplitStep(answered)
    ? walkSequence(answered.side).map(({ step }) => step.id)
    : [];
}

/** Follows what may still be done for a lead, by what really reached them. */
class LeadStory {
  private readonly answered = new Set<string>();

  private readonly chapters: Array<{ allowed: ReadonlySet<string>; at: number }> = [];

  private isStopped = false;

  private readonly lost = new Set<string>();

  private readonly steps: readonly SequenceStep[];

  private readonly to: TextLead;

  private readonly world: TextWorld;

  public constructor(world: TextWorld, to: TextLead, steps: readonly SequenceStep[]) {
    this.steps = steps;
    this.to = to;
    this.world = world;
  }

  /**
   * Has the lead reply to whatever they got last there, else to what they got elsewhere. Without
   * an email to answer they write a new one, which is private and changes nothing.
   */
  public async reply(channel: "chat" | "email"): Promise<void> {
    const heard = textsTo(this.world, this.to).filter(({ text }) => !this.lost.has(text));
    const texts = heard.filter(({ type }) => type !== "comment");
    const wanted = channel === "chat" ? "message" : "email";
    const answered = texts.findLast(({ type }) => type === wanted) ?? texts.at(-1);

    if (heard.length === 0 && actsOn(this.world, this.to.person).length === 0) {
      return;
    }

    const stepId = answered === undefined ? null : await this.stepBehind(answered);

    if (channel === "chat") {
      await replyInChat(this.world, this.to);
    } else if (answered?.type === "email") {
      await replyByEmail(this.world, this.to);
    } else {
      await writeFresh(this.world, this.to);
      return;
    }

    if (stepId === null) {
      this.goOnWith([]);
    } else if (!this.isStopped && !this.answered.has(stepId)) {
      this.answered.add(stepId);
      this.goOnWith(idsUnder(this.steps, stepId));
    }
  }

  /** An email that comes back reached nobody, unless it was answered before. */
  public async bounce(): Promise<void> {
    const last = lastEmailTo(this.world, this.to);
    this.lost.add(last.plain_text ?? "");
    await deliverEvent(this.world, this.world.unipile.bounce(last));
  }

  public async writeByHand(): Promise<void> {
    const { email: address, lead } = this.to;
    const before = emailsTo(this.world, this.to).length;
    const viewer = {
      leadId: lead.id,
      organizationId: lead.organizationId,
      userId: this.world.campaign.userId,
    };
    const seen = { address, after: null, subject: SUBJECT, text: TEXT };
    await this.world.clock.run(
      unlessSequenceSends(async () => leadMessageService.sendEmail(viewer, seen)),
    );

    if (emailsTo(this.world, this.to).length > before) {
      this.isStopped = true;
      this.goOnWith([]);
    }
  }

  public async check(): Promise<void> {
    const done = await prisma.leadStep.findMany({
      where: {
        claimedAt: { not: null },
        leadId: this.to.lead.id,
        state: { in: ["doing", "done"] },
      },
      select: { claimedAt: true, stepId: true, type: true },
    });
    const texts = textsTo(this.world, this.to).filter(({ text }) => text !== TEXT);
    const sent = await Promise.all(
      texts.map(async (text) => ({ at: text.at, stepId: await this.stepBehind(text) })),
    );
    const acts = done.map(({ claimedAt, stepId }) => ({ at: claimedAt?.getTime() ?? 0, stepId }));

    for (const { allowed, at: since } of this.chapters) {
      const later = [...acts, ...sent].filter(({ at }) => at > since);
      expect(later.filter(({ stepId }) => stepId === null || !allowed.has(stepId))).toEqual([]);
    }
  }

  private async stepBehind({ text }: SentText): Promise<string | null> {
    const messages = await leadMessage.listByLead({
      leadId: this.to.lead.id,
      organizationId: this.to.lead.organizationId,
    });
    const id = messages.find((one) => one.kind === "step" && one.text === text)?.leadStepId;
    return id == null ? null : ((await leadStep.findById(id))?.stepId ?? null);
  }

  private goOnWith(ids: readonly string[]): void {
    this.chapters.push({ allowed: new Set(ids), at: Date.now() });
  }
}

/** Somebody a member can write to by hand, with the email Huglead drafted. */
async function bringDraftedLead(world: TextWorld): Promise<TextLead> {
  const to = await bringTextLead(world);
  const messages = { email: { subject: SUBJECT, templateVersion: 1, text: TEXT } };
  await prisma.lead.update({ where: { id: to.lead.id }, data: { messages } });

  return to;
}

/** Lets the clock go on a little, so that it is clear what came before and what after. */
async function then(happen: () => Promise<void>): Promise<void> {
  vi.setSystemTime(Date.now() + time.ONE_SECOND);
  await happen();
  vi.setSystemTime(Date.now() + time.ONE_SECOND);
}

function happening(world: TextWorld, to: TextLead, story: LeadStory, what: LeadEvent["what"]) {
  const hasEmail = () => emailsTo(world, to).length > 0;

  return async (): Promise<void> => {
    switch (what) {
      case "bounce":
        if (hasEmail()) {
          await story.bounce();
        }
        break;
      case "by hand":
        await story.writeByHand();
        break;
      case "chat":
      case "email":
        await story.reply(what);
        break;
      case "machine":
        if (hasEmail()) {
          const headers = [{ name: "Auto-Submitted", value: "auto-replied" }];
          await replyByEmail(world, to, { headers });
        }
        break;
      default: {
        const { linkedin, mailboxes, posts } = world.unipile;
        [linkedin, mailboxes, posts].forEach((place) =>
          place.loseNextAnswer(async () => Response.error()),
        );
      }
    }
  };
}

function arrange(moment: LeadEvent["moment"], happen: () => Promise<void>): void {
  const claim = leadStep.claim.bind(leadStep);
  const claimStep = leadMessage.claimStep.bind(leadMessage);

  if (moment === "during the call") {
    vi.spyOn(leadMessage, "claimStep").mockImplementationOnce(async (press) => {
      const isClaimed = await claimStep(press);
      await happen();
      return isClaimed;
    });
    return;
  }

  vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
    if (moment === "before the claim") {
      await then(happen);
      return claim(step);
    }

    const isClaimed = await claim(step);
    await (step.text === null ? undefined : then(happen));
    return isClaimed;
  });
}

function limitOf({ type }: SentText): number {
  return sequenceLimits.MAX_TEXT_LENGTH[type];
}

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("a sequence with words, whatever people answer (integration)", () => {
  it("only does what stands under the answered text, and sends no broken or repeated text", async () => {
    await fc.assert(
      fc.asyncProperty(worldArbitrary, async ({ events, steps: seeds, written }) => {
        await closeSequenceWorld();
        const world = await openTextWorld({ copies: 2, crons: 2 });
        const { otherwise } = world.writer;
        world.writer.replyNext(
          ...written.map((text) => (text === null ? otherwise : saying({ text }))),
        );
        const to = await bringDraftedLead(world);
        const steps = sequenceOf(seeds);
        const story = new LeadStory(world, to, steps);
        await startSequence(world, steps);
        await world.clock.pass(time.TEN_MINUTES);

        for (const { hours, moment, what } of events) {
          const happen = happening(world, to, story, what);
          await (moment === "now" ? then(happen) : arrange(moment, happen));
          await world.clock.pass(hours * time.ONE_HOUR, 2 * time.ONE_HOUR);
          vi.restoreAllMocks();
          vi.spyOn(console, "log").mockReturnValue(undefined);
          await expectEverybodyCountedOnce(world);
        }

        const until = Date.now() + DAYS_TO_FINISH * time.ONE_DAY;

        while (Date.now() < until && (await placeOf(to))?.stepId !== null) {
          await world.clock.pass(time.ONE_DAY, 4 * time.ONE_HOUR);
        }

        const texts = textsTo(world, to);
        const seen = texts.map(({ text }) => text.trim().toLowerCase());
        expect(seen).toEqual([...new Set(seen)]);
        expect(texts.filter(({ text }) => text.trim() === "" || GAP.test(text))).toEqual([]);
        expect(texts.filter((sent) => sent.text.length > limitOf(sent))).toEqual([]);
        await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
        await story.check();
      }),
      { endOnFailure: true, numRuns: RUNS },
    );
  }, 300_000);
});
