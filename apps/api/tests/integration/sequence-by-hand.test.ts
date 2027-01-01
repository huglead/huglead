import { prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { ROOT_LINE, updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leadMessageService } from "../../src/services/index.js";
import { answerSeen, SUBJECT, TEXT } from "../helpers/lead-email.js";
import { seenMessage, seenProfile } from "../helpers/lead-linkedin.js";
import { addStep, stepsRightAway } from "../helpers/sequence-steps.js";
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
  startSequence,
} from "../helpers/sequence-world.js";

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
    "$hand right after the claim of $sequence: only the sequence writes",
    async ({ hand, sequence }) => {
      const to = await bringDraftedLead();
      const claim = leadStep.claim.bind(leadStep);
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        const isClaimed = await claim(step);
        await byHand[hand](to);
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
        pressed = byHand[hand](to);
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
      await answer();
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
      await leadMessageService.requestConnection(viewerOf(to), seenProfile(to));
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
