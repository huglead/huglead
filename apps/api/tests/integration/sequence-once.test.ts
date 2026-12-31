import { prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runSequences } from "../../src/engine/sequences/run-sequences.js";
import type { EngineClock } from "../helpers/engine-clock.js";
import { addStep, idAt, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  actions,
  actsOn,
  bringLead,
  closeSequenceWorld,
  loseNextAnswer,
  openSequenceWorld,
  placeOf,
  type SequenceAction,
  type SequenceWorld,
  startSequence,
  stepOf,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadStep } = repositories;

let world: SequenceWorld;
let clock: EngineClock;

function sequenceWith(action: SequenceAction): { id: string; steps: SequenceStep[] } {
  if (action !== "withdraw") {
    const steps = stepsRightAway(action);
    return { id: idAt(steps, 0), steps };
  }

  const { id: line, steps } = addStep([], "connect");
  return addStep(updateStep(steps, line, { within: 1 }), "withdraw", { line });
}

async function startWith(action: SequenceAction) {
  const to = await bringLead(world);
  const { id, steps } = sequenceWith(action);
  await startSequence(world, steps);

  if (action === "withdraw") {
    await clock.deliverDue();
    await clock.pass(time.ONE_DAY - time.TEN_MINUTES, time.ONE_DAY / 2);
  }

  const timesDone = () => actsOn(world, to.person).filter((done) => done === action).length;
  expect(timesDone()).toBe(0);

  return { id, timesDone, to };
}

interface Cut {
  cut: (action: SequenceAction) => void;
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
    times: 0,
    when: "between the claim and the call",
  },
  {
    cut: (action) => {
      loseNextAnswer(world, action, async () => {
        throw new TypeError("fetch failed");
      });
    },
    times: 1,
    when: "after the call, without its answer",
  },
  {
    cut: (action) => {
      loseNextAnswer(world, action, async () =>
        Response.json({ type: "provider/server_error" }, { status: httpStatus.BAD_GATEWAY }),
      );
    },
    times: 1,
    when: "after the call, with an answer that says nothing",
  },
  {
    cut: (action) => {
      loseNextAnswer(world, action, async () => {
        clock.kill();
        return Promise.withResolvers<Response>().promise;
      });
    },
    times: 1,
    when: "during the call, for good",
  },
  {
    cut: () => {
      const claim = leadStep.claim.bind(leadStep);
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        vi.spyOn(leadStep, "change").mockRejectedValueOnce(new Error("cut off"));
        return claim(step);
      });
    },
    times: 1,
    when: "between the call and the saved result",
  },
];

beforeEach(async () => {
  world = await openSequenceWorld({ copies: 3, crons: 2 });
  ({ clock } = world);
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("no step is done twice for a lead (integration)", () => {
  it.each(actions.flatMap((action) => cuts.map((cut) => ({ action, ...cut }))))(
    "$action, with every job three times and cut off $when",
    async ({ action, cut, times }) => {
      const { id, timesDone, to } = await startWith(action);

      cut(action);
      await clock.runCron();
      await clock.pass(time.THIRTY_MINUTES);
      await clock.pass(time.ONE_DAY, time.ONE_DAY / 2);

      expect(timesDone()).toBe(times);
      await expect(stepOf(to, id)).resolves.toMatchObject({ skippedFor: null, state: "done" });
      await expect(placeOf(to)).resolves.toMatchObject(
        action === "connect"
          ? { stepId: id }
          : { outcome: action === "withdraw" ? "declined" : "done", stepId: null },
      );
    },
  );

  it.each(actions)("%s, when a second job overtakes the first, which is slow", async (action) => {
    const { id, timesDone, to } = await startWith(action);
    vi.setSystemTime(Date.now() + time.TEN_MINUTES);
    await runSequences();
    const { id: leadStepId } = await stepOf(to, id);
    const job = { leadStepId, type: "sequence.step" } as const;
    expect(clock.jobs).toContainEqual(job);

    const calling = Promise.withResolvers<undefined>();
    const answer = Promise.withResolvers<Response>();
    loseNextAnswer(world, action, async () => {
      calling.resolve(undefined);
      return answer.promise;
    });
    const claim = leadStep.claim.bind(leadStep);
    const others: Array<Promise<boolean>> = [];
    vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);
      others.push(clock.deliver(job));
      await calling.promise;

      return claim(step);
    });
    await clock.deliver(job);
    expect(timesDone()).toBe(1);

    answer.resolve(Response.json({}, { status: httpStatus.CREATED }));
    await Promise.all(others);

    await expect(stepOf(to, id)).resolves.toMatchObject({ state: "done" });
    expect(timesDone()).toBe(1);
  });
}, 60_000);
