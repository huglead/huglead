import { prisma, repositories } from "@huglead/db";
import { errors, httpStatus, limits, time } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { ROOT_LINE, updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordOutcomesTool } from "../../src/engine/tools/record-outcomes.tool.js";
import { env } from "../../src/env.js";
import { claimPlaces } from "../../src/lib/claim-places.js";
import { readClaim } from "../../src/lib/claims.js";
import { leadMessageService, leadService } from "../../src/services/index.js";
import { answerSeen, SUBJECT, TEXT } from "../helpers/lead-email.js";
import { seenMessage, seenProfile, type LinkedinLead } from "../helpers/lead-linkedin.js";
import { editTo } from "../helpers/sequence-editing.js";
import { expectEverybodyCountedOnce } from "../helpers/sequence-people.js";
import { addStep, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  emailsTo,
  openTextWorld,
  replyByEmail,
  runSteps,
  textsTo,
  type TextLead,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  actsOn,
  bringLead,
  closeSequenceWorld,
  placeOf,
  SEQUENCE_FLAGS,
  startSequence,
} from "../helpers/sequence-world.js";
import { toolCaller } from "../helpers/tool-caller.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadMessage, leadStep } = repositories;

let world: TextWorld;

function viewerOf({ lead }: Pick<TextLead, "lead">) {
  const { organizationId } = lead;
  return { leadId: lead.id, organizationId, userId: world.campaign.userId };
}

const byHand = {
  email: async (to: TextLead): Promise<LeadConversationDto> =>
    leadMessageService.sendEmail(viewerOf(to), {
      address: to.email,
      after: null,
      subject: SUBJECT,
      text: TEXT,
    }),
  message: async (to: TextLead): Promise<LeadConversationDto> =>
    leadMessageService.sendMessage(viewerOf(to), seenMessage(to)),
};

const ways = ["email", "message"] as const;

const SEQUENCE_WAS_FIRST = { message: errors.SEQUENCE_SENDING, status: httpStatus.CONFLICT };

const stepsOf = { email: stepsRightAway("email"), message: stepsRightAway("connect", "message") };

async function bringDraftedLead(): Promise<TextLead> {
  const to = await bringTextLead(world);
  const messages = {
    direct: { subject: null, templateVersion: 1, text: seenMessage(to).text },
    email: { subject: SUBJECT, templateVersion: 1, text: TEXT },
  };
  await prisma.lead.update({ where: { id: to.lead.id }, data: { messages } });

  return to;
}

function handWritten(to: TextLead): string[] {
  const own = [TEXT, seenMessage(to).text];
  return textsTo(world, to)
    .map(({ text }) => text)
    .filter((text) => own.includes(text));
}

beforeEach(async () => {
  world = await openTextWorld({ copies: 2, crons: 2 });
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("somebody writes by hand while a sequence runs (integration)", () => {
  it.each(ways.flatMap((hand) => ways.map((sequence) => ({ hand, sequence }))))(
    "$hand right before the claim of $sequence: only the member writes",
    async ({ hand, sequence }) => {
      const to = await bringDraftedLead();
      const claim = leadStep.claim.bind(leadStep);
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        await byHand[hand](to);
        return claim(step);
      });
      await runSteps(world, addStep(stepsOf[sequence], "visit").steps, time.ONE_HOUR);

      expect(textsTo(world, to)).toHaveLength(1);
      expect(handWritten(to)).toHaveLength(1);
      expect(actsOn(world, to.person)).toEqual([]);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
    },
  );

  it.each(ways.flatMap((hand) => ways.map((sequence) => ({ hand, sequence }))))(
    "$hand right after the claim of $sequence: only the sequence writes, and the member hears why",
    async ({ hand, sequence }) => {
      const to = await bringDraftedLead();
      const claim = leadStep.claim.bind(leadStep);
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        const isClaimed = await claim(step);
        await expect(byHand[hand](to)).rejects.toMatchObject(SEQUENCE_WAS_FIRST);
        return isClaimed;
      });
      await runSteps(world, stepsOf[sequence], time.TEN_MINUTES);

      expect(textsTo(world, to)).toHaveLength(1);
      expect(handWritten(to)).toEqual([]);
    },
  );

  it.each(ways)("%s at the very same moment: one of them writes", async (hand) => {
    for (let round = 0; round < 6; round += 1) {
      const to = await bringDraftedLead();
      const claim = leadStep.claim.bind(leadStep);
      let pressed: Promise<unknown> = Promise.resolve();
      const spy = vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        const claimed = claim(step);
        pressed = Promise.allSettled([byHand[hand](to)]);
        return claimed;
      });

      if (round === 0) {
        await startSequence(world, stepsOf[hand]);
      }

      await world.clock.pass(time.FIFTEEN_MINUTES);
      expect(spy).toHaveBeenCalled();
      await pressed;

      expect(textsTo(world, to)).toHaveLength(1);
    }
  });

  it("an answer waits while the sequence sends, and goes out once it is through", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(world, addStep(steps, "followup", { line }).steps);
    await replyByEmail(world, to);
    const answer = async (): Promise<LeadConversationDto> => {
      const { messages } = await leadMessageService.conversation(viewerOf(to));
      return leadMessageService.answer(viewerOf(to), answerSeen(messages, "Of course"));
    };
    const claim = leadStep.claim.bind(leadStep);
    let sentMeanwhile: number | null = null;
    vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
      const isClaimed = await claim(step);
      await expect(answer()).rejects.toMatchObject(SEQUENCE_WAS_FIRST);
      sentMeanwhile = emailsTo(world, to).length;
      return isClaimed;
    });
    await world.clock.pass(time.TEN_MINUTES);
    expect(sentMeanwhile).toBe(1);
    expect(emailsTo(world, to)).toHaveLength(2);

    await answer();
    await world.clock.deliverDue();
    expect(emailsTo(world, to)).toHaveLength(3);
    await world.clock.pass(time.ONE_HOUR);
    expect(emailsTo(world, to)).toHaveLength(3);
    await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
  });

  it("an invitation by hand isn't sent a second time by the sequence", async () => {
    const { accountId, unipile } = world;
    const to = await bringLead(world);
    const { id, steps } = addStep([], "connect");
    const claim = leadStep.claim.bind(leadStep);
    vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
      const isClaimed = await claim(step);
      await expect(
        leadMessageService.requestConnection(viewerOf(to), seenProfile(to)),
      ).rejects.toMatchObject(SEQUENCE_WAS_FIRST);
      return isClaimed;
    });
    await runSteps(world, updateStep(steps, id, { note: true }));

    expect(unipile.linkedin.requests).toEqual([
      expect.objectContaining({ accountId, personId: to.person.id }),
    ]);
  });

  it("a text that LinkedIn never took is hidden, and the member may write instead", async () => {
    const to = await bringDraftedLead();
    const { linkedin } = world.unipile;
    linkedin.loseNextAnswer(async () => {
      linkedin.messages.pop();
      throw new TypeError("fetch failed");
    });
    const { steps } = addStep(stepsOf.message, "visit");
    await runSteps(world, steps, time.ONE_HOUR);
    const { messages } = await leadMessageService.conversation(viewerOf(to));
    expect(messages.map(({ kind }) => kind)).toEqual(["request"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: ROOT_LINE });

    await byHand.message(to);
    expect(handWritten(to)).toHaveLength(1);
    await expect(leadMessage.listByLead(viewerOf(to))).resolves.toMatchObject([
      { kind: "request" },
      { kind: "step", state: "not_found" },
      { kind: "first", state: "sent" },
    ]);
  });
}, 60_000);

describe("whoever writes to a lead or decides on them by hand (integration)", () => {
  const LATER = addStep([], "visit", { wait: waitOf(1) }).steps;

  async function record(to: TextLead, outcome: string): Promise<unknown> {
    const { id: lead_id, organizationId } = to.lead;
    return recordOutcomesTool.call(toolCaller(organizationId), {
      outcomes: [{ lead_id, outcome }],
    });
  }

  async function waitingLead(): Promise<TextLead> {
    const to = await bringDraftedLead();
    await startSequence(world, LATER);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });

    return to;
  }

  type Decisions = Record<string, (to: TextLead) => Promise<unknown>>;

  /** Whoever wrote to a lead elsewhere says so in one of these ways, without any message here. */
  const sayings: Decisions = {
    "marks the message as sent": async (to) =>
      leadService.markSent(viewerOf(to), { channel: "direct", text: "Hi" }),
    "records over MCP what happened": async (to) => record(to, "contacted"),
    "sets another status": async (to) => leadService.setStatus(viewerOf(to), "contacted"),
  };

  const decisions: Decisions = {
    ...sayings,
    "rejects them": async (to) =>
      leadService.reject({ ...viewerOf(to), isPreview: false }, { reason: null }),
    "sends an email": byHand.email,
    "sends a message": byHand.message,
  };

  it.each(Object.entries(decisions))("%s, and has them from then on", async (_, decide) => {
    const to = await waitingLead();
    await decide(to);

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
    await world.clock.pass(time.ONE_DAY + time.ONE_HOUR, time.ONE_HOUR);
    expect(actsOn(world, to.person)).toEqual([]);
  });

  it.each(Object.entries(decisions))(
    "%s while the flag is off, and nothing goes out once it is back",
    async (_, decide) => {
      const to = await waitingLead();
      env.FEATURE_FLAGS_ON = ["send-from-huglead"];
      await decide(to);
      env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;

      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped" });
      await world.clock.pass(time.ONE_DAY + time.ONE_HOUR, time.ONE_HOUR);
      expect(actsOn(world, to.person)).toEqual([]);
    },
  );

  it.each(Object.entries(sayings))(
    "%s after the last step, and a new step is for everybody else",
    async (_, decide) => {
      const [to, other] = [await bringDraftedLead(), await bringDraftedLead()];
      const steps = stepsRightAway("visit");
      await runSteps(world, steps);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "done", stepId: null });
      await decide(to);

      await editTo(world, addStep(steps, "email").steps);
      await world.clock.pass(time.ONE_HOUR);

      expect(emailsTo(world, other)).toHaveLength(1);
      expect(textsTo(world, to)).toEqual([]);
      await expect(placeOf(to)).resolves.toEqual({
        endLine: null,
        outcome: "stopped",
        stepId: null,
      });
      await expectEverybodyCountedOnce(world);
    },
  );

  it("invites them, and has them from then on", async () => {
    const to = await bringLead(world);
    await startSequence(world, LATER);
    await leadMessageService.requestConnection(viewerOf(to), seenProfile(to));

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped" });
    expect(actsOn(world, to.person)).toEqual(["connect"]);
  });

  it("has them after the message that the sequence sent before is marked as sent", async () => {
    const to = await bringDraftedLead();
    const { steps } = addStep(stepsOf.email, "visit", { wait: waitOf(1) });
    await runSteps(world, steps);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });
    await leadService.markSent(viewerOf(to), { channel: "direct", text: "Hi" });

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
  });

  it.each<[string, () => Promise<LinkedinLead>]>([
    [
      "an invitation",
      async () => {
        const to = await bringLead(world);
        await startSequence(world, LATER);
        await leadMessageService.requestConnection(viewerOf(to), seenProfile(to));
        return to;
      },
    ],
    [
      "a message",
      async () => {
        const to = await waitingLead();
        await byHand.message(to);
        return to;
      },
    ],
  ])("has them after %s, even when ending the sequence failed at first", async (_, write) => {
    const { sequenceLead } = repositories;
    vi.spyOn(sequenceLead, "takeOver").mockRejectedValueOnce(new Error("D1 is busy"));
    const to = await write();
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });
    await world.clock.runCron();

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
  });

  it("answers them, and has them from then on", async () => {
    const to = await bringTextLead(world);
    const { id: line, steps } = addStep([], "email");
    await runSteps(world, addStep(steps, "visit", { line, wait: waitOf(1) }).steps);
    await replyByEmail(world, to);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });
    const { messages } = await leadMessageService.conversation(viewerOf(to));
    await leadMessageService.answer(viewerOf(to), answerSeen(messages, "Of course"));

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped" });
  });

  it("leaves them where they are when nothing went out", async () => {
    const to = await waitingLead();
    vi.spyOn(repositories.leadMessage, "claimFirst").mockResolvedValueOnce(false);
    await byHand.message(to);
    world.unipile.linkedin.loseNextAnswer(async () =>
      Response.json(
        { status: httpStatus.UNPROCESSABLE_CONTENT, title: "No", type: "errors/cannot_resend_yet" },
        { status: httpStatus.UNPROCESSABLE_CONTENT },
      ),
    );
    await byHand.message(to);

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });
  });

  it("decides on leads of their own organization alone", async () => {
    const to = await waitingLead();
    await recordOutcomesTool.call(toolCaller(crypto.randomUUID()), {
      outcomes: [{ lead_id: to.lead.id, outcome: "won" }],
    });

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });
  });
}, 60_000);

describe("an answer by hand and the limits of a day (integration)", () => {
  const LIMIT = limits.MAX_FIRST_EMAILS_PER_DAY;

  async function emailPlaces(): Promise<string> {
    const { id, providerUserId } = await prisma.sendingAccount.findFirstOrThrow({
      where: { unipileAccountId: world.mailboxId },
    });
    return `sending:email:${providerUserId ?? id}`;
  }

  async function countTaken(): Promise<number> {
    const key = await emailPlaces();
    const places = Array.from({ length: LIMIT }, async (_, place) =>
      readClaim(`${key}:${String(place + 1)}`),
    );
    return (await Promise.all(places)).filter((claim) => claim !== null).length;
  }

  async function answerTo(to: TextLead): Promise<void> {
    const { messages } = await leadMessageService.conversation(viewerOf(to));
    await leadMessageService.answer(viewerOf(to), answerSeen(messages, "Of course"));
    expect(emailsTo(world, to)).toHaveLength(2);
  }

  async function bringReply(): Promise<TextLead> {
    const to = await bringTextLead(world);
    await runSteps(world, stepsOf.email);
    await replyByEmail(world, to);
    await expect(countTaken()).resolves.toBe(1);

    return to;
  }

  it("takes a place that the sequence would else use", async () => {
    await answerTo(await bringReply());
    await expect(countTaken()).resolves.toBe(2);
  });

  it("goes out without one when none is left", async () => {
    const to = await bringReply();
    const limit = { count: LIMIT, key: await emailPlaces(), lifetimeMs: time.ONE_DAY };

    for (let place = 1; place < LIMIT; place += 1) {
      await claimPlaces([limit], { id: crypto.randomUUID() });
    }

    await expect(countTaken()).resolves.toBe(LIMIT);
    await answerTo(to);
  });

  it("takes none for who has no sequences", async () => {
    const to = await bringReply();
    env.FEATURE_FLAGS_ON = ["send-from-huglead"];
    await answerTo(to);
    await expect(countTaken()).resolves.toBe(1);
  });
}, 60_000);
