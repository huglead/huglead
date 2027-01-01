import { prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { sequenceDailyLimits, updateStep } from "@huglead/shared/sequence";
import fc from "fast-check";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../../src/env.js";
import { leadMessageService, sequencePeopleService } from "../../src/services/index.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { type LinkedinLead, seenProfile } from "../helpers/lead-linkedin.js";
import { expectEverybodyCountedOnce } from "../helpers/sequence-people.js";
import { addStep, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  actions,
  actsOf,
  actsOn,
  bringLead,
  closeSequenceWorld,
  loseNextAnswer,
  mostInADay,
  openSequenceWorld,
  placeOf,
  SEQUENCE_FLAGS,
  type SequenceAction,
  type SequenceWorld,
  setAccountStatus,
  startSequence,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadStep } = repositories;
const RUNS = 8;
const LEADS = 3;
const DAYS_TO_FINISH = 10;

const cutArbitrary = fc.constantFrom(
  "before the claim",
  "after the claim",
  "answer",
  "save",
  "job",
);

const stopArbitrary = fc.constantFrom("flag", "pause", "sign out");

const eventArbitrary = fc.record({
  action: fc.constantFrom(...actions),
  minutes: fc.constantFrom(5, 15, 40, 1600),
  what: fc.oneof(
    { arbitrary: cutArbitrary, weight: 3 },
    { arbitrary: stopArbitrary, weight: 2 },
    fc.constantFrom("accept", "by hand", "join", "stop", "stop and undo"),
  ),
});

type SequenceEvent = typeof eventArbitrary extends fc.Arbitrary<infer T> ? T : never;

function warmSteps(): SequenceStep[] {
  const { id: line, steps } = addStep(stepsRightAway("visit", "like", "follow"), "connect");
  return addStep(updateStep(steps, line, { within: 1 }), "withdraw", { line }).steps;
}

function cutOff(world: SequenceWorld, cut: SequenceEvent["what"], action: SequenceAction): void {
  const claim = leadStep.claim.bind(leadStep);

  switch (cut) {
    case "answer":
      loseNextAnswer(world, action, async () => Response.error());
      break;
    case "job":
      loseNextAnswer(world, action, async () => {
        world.clock.kill();
        return Promise.withResolvers<Response>().promise;
      });
      break;
    case "save":
      vi.spyOn(leadStep, "change").mockRejectedValueOnce(new Error("cut off"));
      break;
    default:
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        if (cut === "after the claim") {
          await claim(step);
        }

        throw new Error("cut off");
      });
  }
}

async function pass({ clock }: SequenceWorld, ms: number): Promise<void> {
  await clock.pass(ms, ms > time.ONE_HOUR ? 4 * time.ONE_HOUR : time.FIVE_MINUTES);
}

async function stopFor(world: SequenceWorld, stop: SequenceEvent["what"], ms: number) {
  const countActs = () => actions.flatMap((action) => actsOf(world.unipile, action)).length;

  switch (stop) {
    case "flag":
      env.FEATURE_FLAGS_ON = ["send-from-huglead"];
      break;
    case "pause":
      await switchSequence(world, "paused");
      break;
    default:
      await setAccountStatus(world, "disconnected");
  }

  const before = countActs();
  await pass(world, ms);
  expect(countActs()).toBe(before);

  env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;
  await setAccountStatus(world, "running");
  await switchSequence(world, "running");
}

async function inviteByHand(world: SequenceWorld): Promise<void> {
  const { lead, ...to } = await bringLead(world);
  await world.clock.run(
    leadMessageService.requestConnection(
      { leadId: lead.id, organizationId: lead.organizationId, userId: world.campaign.userId },
      seenProfile(to),
    ),
  );
}

async function passUntilAllFinished(
  world: SequenceWorld,
  leads: readonly LinkedinLead[],
): Promise<void> {
  const until = Date.now() + DAYS_TO_FINISH * time.ONE_DAY;
  const isFinished = async (to: LinkedinLead) => (await placeOf(to))?.stepId === null;

  while (Date.now() < until && !(await Promise.all(leads.map(isFinished))).every(Boolean)) {
    await world.clock.pass(6 * time.ONE_HOUR, 6 * time.ONE_HOUR);
  }
}

async function acceptOne(world: SequenceWorld, leads: readonly LinkedinLead[]): Promise<void> {
  const { accountId, unipile } = world;
  const asked = leads.find(
    ({ person }) => actsOn(world, person).at(-1) === "connect" && person.distance !== null,
  );

  if (asked !== undefined) {
    unipile.linkedin.relate(accountId, asked.person, { distance: "FIRST_DEGREE", request: null });
  }
}

/** Stops it for whoever is still on a step, and takes that back for one of the two presses. */
async function stopOne(
  world: SequenceWorld,
  leads: readonly LinkedinLead[],
  what: SequenceEvent["what"],
): Promise<void> {
  for (const { lead } of leads) {
    const { id: leadId, organizationId } = lead;
    const pressed = await sequencePeopleService.find({ ...world.campaign, leadId });

    if (pressed.outcome === null) {
      await sequencePeopleService.setStopped({ isStopped: true, leadId, organizationId });
      await expectEverybodyCountedOnce(world);

      if (what === "stop and undo") {
        await sequencePeopleService.setStopped({ isStopped: false, leadId, organizationId });
      }

      return;
    }
  }
}

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("a sequence, whatever happens to it (integration)", () => {
  it("does each step once at most, does nothing while it is stopped, keeps every limit and loses nobody", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(eventArbitrary, { maxLength: 7, minLength: 1 }), async (events) => {
        await closeSequenceWorld();
        const world = await openSequenceWorld({ copies: 2, crons: 2 });
        serveDurableObjects({ onCall: () => vi.setSystemTime(Date.now() + 1) });
        const leads: LinkedinLead[] = [];

        for (let brought = 0; brought < LEADS; brought += 1) {
          leads.push(await bringLead(world));
        }

        await startSequence(world, warmSteps());

        for (const { action, minutes, what } of events) {
          const ms = minutes * time.ONE_MINUTE;

          if (what === "flag" || what === "pause" || what === "sign out") {
            await stopFor(world, what, ms);
          } else if (what === "by hand") {
            await inviteByHand(world);
          } else if (what === "join") {
            leads.push(await bringLead(world));
          } else if (what === "accept") {
            await acceptOne(world, leads);
          } else if (what === "stop" || what === "stop and undo") {
            await stopOne(world, leads, what);
          } else {
            cutOff(world, what, action);
          }

          await pass(world, ms);
          await expectEverybodyCountedOnce(world);
        }

        await passUntilAllFinished(world, leads);
        await expectEverybodyCountedOnce(world);

        for (const to of leads) {
          const done = actsOn(world, to.person);
          expect(done).toEqual([...new Set(done)]);
          await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
        }

        for (const action of actions) {
          expect(mostInADay(actsOf(world.unipile, action))).toBeLessThanOrEqual(
            sequenceDailyLimits[action].count,
          );
        }
      }),
      { endOnFailure: true, numRuns: RUNS, timeout: time.THIRTY_SECONDS },
    );
  }, 120_000);
});
