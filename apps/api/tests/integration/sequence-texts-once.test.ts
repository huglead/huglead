import { type LeadStep, prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addStep, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  openTextWorld,
  type TextLead,
  textsTo,
  type TextType,
  textTypes,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import { actsOn, closeSequenceWorld, startSequence, stepOf } from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadMessage, leadStep } = repositories;

let world: TextWorld;

interface Started {
  id: string;
  to: TextLead;
}

const BEFORE: Readonly<Record<TextType, readonly SequenceStep["type"][]>> = {
  comment: [],
  email: [],
  followup: ["email"],
  message: ["connect"],
};

async function hasArrived({ id: stepId, to }: Started): Promise<boolean> {
  const where = { leadId_stepId: { leadId: to.lead.id, stepId } };
  return (await prisma.leadStep.findUnique({ where })) !== null;
}

/** Starts a sequence and stops the clock right before its text of this type is handed out. */
async function startWith(type: TextType): Promise<Started & { before: number }> {
  const to = await bringTextLead(world);
  const before = stepsRightAway(...BEFORE[type]);
  const short = before.reduce((all, { id }) => updateStep(all, id, { within: 1 }), before);
  const { id, steps } = addStep(short, type);
  await startSequence(world, addStep(steps, "visit").steps);
  const started = { id, to };

  while (!(await hasArrived(started))) {
    const isLong = type === "followup" && textsTo(world, to).length > 0;
    await (isLong
      ? world.clock.pass(6 * time.ONE_HOUR, 6 * time.ONE_HOUR)
      : world.clock.deliverDue());
    await (isLong ? undefined : world.clock.pass(time.ONE_MINUTE));
  }

  return { ...started, before: textsTo(world, to).length };
}

function loseAnswer(type: TextType, answer: () => Promise<Response>): void {
  const { linkedin, mailboxes, posts } = world.unipile;
  const place = { comment: posts, email: mailboxes, followup: mailboxes, message: linkedin }[type];
  place.loseNextAnswer(answer);
}

/** Takes back what was sent last, as when it never arrived. */
function loseText(type: TextType): void {
  const { linkedin, mailboxes, posts } = world.unipile;
  const sent = {
    comment: posts.comments,
    email: mailboxes.sent,
    followup: mailboxes.sent,
    message: linkedin.messages,
  };
  sent[type].pop();
}

interface Cut {
  cut: (type: TextType) => void;
  /** How the step ends when it isn't simply done. */
  ends?: Partial<Pick<LeadStep, "skippedFor" | "state">>;
  times: number;
  when: string;
}

const cuts: readonly Cut[] = [
  { cut: () => undefined, times: 1, when: "nowhere" },
  {
    cut: () => {
      vi.spyOn(leadStep, "claim").mockRejectedValueOnce(new Error("cut off"));
    },
    times: 1,
    when: "before the claim",
  },
  {
    cut: () => {
      const claim = leadStep.claim.bind(leadStep);
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        await claim(step);
        throw new Error("cut off");
      });
    },
    times: 1,
    when: "between the claim and the message row",
  },
  {
    cut: () => {
      const claimStep = leadMessage.claimStep.bind(leadMessage);
      vi.spyOn(leadMessage, "claimStep").mockImplementationOnce(async (press) => {
        await claimStep(press);
        throw new Error("cut off");
      });
    },
    times: 0,
    when: "between the message row and the call",
  },
  {
    cut: (type) => {
      loseAnswer(type, async () => {
        loseText(type);
        throw new TypeError("fetch failed");
      });
    },
    ends: { skippedFor: "not_sent", state: "skipped" },
    times: 0,
    when: "during a call that never arrived",
  },
  {
    cut: (type) => {
      loseAnswer(type, async () => {
        throw new TypeError("fetch failed");
      });
    },
    times: 1,
    when: "after the call, without its answer",
  },
  {
    cut: (type) => {
      loseAnswer(type, async () =>
        Response.json({ type: "provider/server_error" }, { status: httpStatus.BAD_GATEWAY }),
      );
    },
    times: 1,
    when: "after the call, with an answer that says nothing",
  },
  {
    cut: (type) => {
      loseAnswer(type, async () => {
        world.clock.kill();
        return Promise.withResolvers<Response>().promise;
      });
    },
    times: 1,
    when: "during the call, for good",
  },
  {
    cut: () => {
      vi.spyOn(leadMessage, "markSent").mockRejectedValueOnce(new Error("cut off"));
    },
    times: 1,
    when: "between the call and what became of the message",
  },
  {
    cut: () => {
      const claimStep = leadMessage.claimStep.bind(leadMessage);
      vi.spyOn(leadMessage, "claimStep").mockImplementationOnce(async (press) => {
        vi.spyOn(leadStep, "change").mockRejectedValueOnce(new Error("cut off"));
        return claimStep(press);
      });
    },
    times: 1,
    when: "between the call and the saved result",
  },
];

beforeEach(async () => {
  world = await openTextWorld({ copies: 3, crons: 2 });
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("no text goes out twice (integration)", () => {
  it.each(textTypes.flatMap((type) => cuts.map((cut) => ({ type, ...cut }))))(
    "$type, with every job three times and cut off $when",
    async ({ cut, ends = {}, times, type }) => {
      const { before, id, to } = await startWith(type);

      cut(type);
      await world.clock.pass(time.ONE_HOUR);
      await world.clock.pass(4 * time.ONE_DAY, 12 * time.ONE_HOUR);

      expect(textsTo(world, to)).toHaveLength(before + times);
      await expect(stepOf(to, id)).resolves.toMatchObject({
        skippedFor: null,
        state: "done",
        ...ends,
      });
      expect(actsOn(world, to.person)).toEqual(["visit"]);
    },
  );

  it.each(textTypes)("%s, when an old job comes back after the step was put back", async (type) => {
    const { before, id, to } = await startWith(type);
    const { clock } = world;
    const claim = leadStep.claim.bind(leadStep);
    const goOn = Promise.withResolvers<undefined>();
    const isStuck = Promise.withResolvers<undefined>();
    vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
      const isClaimed = await claim(step);
      isStuck.resolve(undefined);
      clock.kill();
      await goOn.promise;
      return isClaimed;
    });

    await clock.pass(time.TEN_MINUTES);
    await isStuck.promise;
    await clock.pass(time.ONE_HOUR);
    expect(textsTo(world, to)).toHaveLength(before + 1);
    const { claimedAt } = await stepOf(to, id);

    goOn.resolve(undefined);
    await vi.waitFor(async () => {
      expect(vi.mocked(leadStep.claim).mock.settledResults[0]?.type).toBe("fulfilled");
    });
    await clock.pass(time.TEN_MINUTES);

    expect(textsTo(world, to)).toHaveLength(before + 1);
    await expect(stepOf(to, id)).resolves.toMatchObject({ claimedAt, state: "done" });
  });
}, 60_000);
