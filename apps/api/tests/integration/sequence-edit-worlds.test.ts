import { prisma, repositories } from "@huglead/db";
import { errors, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import {
  entryOf,
  insertStep,
  removeStep,
  ROOT_LINE,
  sequenceProblems,
  stepsOfLine,
  updateStep,
} from "@huglead/shared/sequence";
import fc from "fast-check";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import { changeSteps, endEdit, sequenceNow, startEdit } from "../helpers/sequence-editing.js";
import { expectEverybodyCountedOnce } from "../helpers/sequence-people.js";
import { addStep, idAt, NO_VALUES, waitOf } from "../helpers/sequence-steps.js";
import {
  acceptInvitation,
  actions,
  actsOf,
  actsOn,
  bringLead,
  closeSequenceWorld,
  openSequenceWorld,
  placeOf,
  type SequenceWorld,
  startSequence,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { campaignSequence, leadStep, sequenceLead } = repositories;
const RUNS = 8;
const LEADS = 2;
const DAYS_TO_FINISH = 20;

const placeArbitrary = { index: fc.nat({ max: 3 }), isAside: fc.boolean() };

const changeArbitrary = fc.oneof(
  {
    arbitrary: fc.record({
      ...placeArbitrary,
      hours: fc.constantFrom(1, 30),
      type: fc.constantFrom("visit" as const, "like" as const, "follow" as const),
      what: fc.constant("add" as const),
    }),
    weight: 4,
  },
  fc.record({ ...placeArbitrary, what: fc.constant("remove" as const) }),
  fc.record({
    ...placeArbitrary,
    hours: fc.constantFrom(1, 5, 50),
    what: fc.constant("wait" as const),
  }),
  fc.record({ days: fc.integer({ max: 3, min: 1 }), what: fc.constant("days to answer" as const) }),
);

type StepChange = typeof changeArbitrary extends fc.Arbitrary<infer T> ? T : never;

const editArbitrary = fc.record({
  accepts: fc.constantFrom("before", "meanwhile", "never"),
  breaksOffAt: fc.option(fc.constantFrom("waits", "days", "steps", "places", "end")),
  changes: fc.array(changeArbitrary, { maxLength: 4, minLength: 1 }),
  hoursBefore: fc.constantFrom(0, 3, 40),
  hoursMeanwhile: fc.constantFrom(0, 30),
  isDuringStep: fc.boolean(),
  isPaused: fc.boolean(),
  joins: fc.boolean(),
});

type Edit = typeof editArbitrary extends fc.Arbitrary<infer T> ? T : never;

/** An invitation, a visit behind Accepted, and a withdrawal behind Not accepted. */
function firstSteps(): SequenceStep[] {
  const { id: line, steps } = addStep([], "connect");
  return addStep(addStep(steps, "visit").steps, "withdraw", { line }).steps;
}

/** The steps after one change, or as they were when nobody could make that one. */
function stepsAfter(steps: readonly SequenceStep[], change: StepChange): readonly SequenceStep[] {
  const inviteId = idAt(steps, 0);

  if (change.what === "days to answer") {
    return updateStep(steps, inviteId, { within: change.days });
  }

  const line = change.isAside ? inviteId : ROOT_LINE;
  const onLine = stepsOfLine(steps, line) ?? [];
  const at = onLine[change.index];

  if (change.what === "add") {
    const index = Math.min(change.index, onLine.length);
    const { id, steps: longer } = insertStep(steps, { index, line }, change.type);
    const next = updateStep(longer, id, { wait: waitOf(change.hours, "hours") });
    const isAgain = onLine.some(({ type }) => type === change.type);

    return isAgain || sequenceProblems(next, NO_VALUES).length > 0 ? steps : next;
  }

  const entry = at === undefined ? null : entryOf(steps, at.id);

  if (entry === null || entry.step.id === inviteId) {
    return steps;
  }

  return change.what === "wait"
    ? updateStep(steps, entry.step.id, { wait: waitOf(change.hours, "hours") })
    : removeStep(steps, entry).steps;
}

/** Breaks the next Done off. Resolves to what takes that back in case it never came so far. */
function breakOffAt(step: NonNullable<Edit["breaksOffAt"]>): () => void {
  const spies = {
    days: () => vi.spyOn(leadStep, "changeAnswerDays"),
    end: () => vi.spyOn(campaignSequence, "finishEditing"),
    places: () => vi.spyOn(sequenceLead, "goOn"),
    steps: () => vi.spyOn(leadStep, "create"),
    waits: () => vi.spyOn(leadStep, "changeWaits"),
  };

  const spy = spies[step]();
  spy.mockRejectedValueOnce(new Error("cut off"));

  return () => spy.mockRestore();
}

async function unless(message: string, work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (err) {
    if (!(err instanceof Error && err.message === message)) {
      throw err;
    }
  }
}

class EditedWorld {
  public readonly leads: LinkedinLead[] = [];

  private readonly world: SequenceWorld;

  public constructor(world: SequenceWorld) {
    this.world = world;
  }

  public async join(): Promise<void> {
    this.leads.push(await bringLead(this.world));
  }

  public async pass(hours: number): Promise<void> {
    await this.world.clock.pass(hours * time.ONE_HOUR, Math.min(hours, 4) * time.ONE_HOUR);
  }

  public async edit({ changes, ...edit }: Edit): Promise<void> {
    const { world } = this;

    if (edit.accepts === "before") {
      await this.acceptOne();
    }

    await this.pass(edit.hoursBefore);

    if (edit.joins) {
      await this.join();
    }

    await this.begin(edit.isDuringStep);
    const before = this.countActs();

    if (edit.isPaused) {
      await switchSequence(world, "paused");
    }

    for (const change of changes) {
      const { steps } = await sequenceNow(world);
      await unless(errors.SEQUENCE_STEP_PASSED, changeSteps(world, stepsAfter(steps, change)));
    }

    if (edit.accepts === "meanwhile") {
      await this.acceptOne();
    }

    await this.pass(edit.hoursMeanwhile);

    if (edit.breaksOffAt !== null) {
      const goOn = breakOffAt(edit.breaksOffAt);
      await unless("cut off", endEdit(world));
      goOn();
    }

    expect(this.countActs()).toBe(before);
    await Promise.all([endEdit(world), endEdit(world)]);
    await expectEverybodyCountedOnce(world);

    if (edit.isPaused) {
      await this.pass(edit.hoursMeanwhile);
      expect(this.countActs()).toBe(before);
      await switchSequence(world, "running");
    }
  }

  public async finish(): Promise<void> {
    const until = Date.now() + DAYS_TO_FINISH * time.ONE_DAY;
    const isOnStep = async (to: LinkedinLead) => (await placeOf(to))?.stepId !== null;

    while (Date.now() < until && (await Promise.all(this.leads.map(isOnStep))).includes(true)) {
      await this.pass(12);
    }
  }

  /** What a lead must have got: every step of the way they went, as the steps are by now. */
  public async expectedFor(to: LinkedinLead): Promise<string[]> {
    const { steps } = await sequenceNow(this.world);
    const place = await placeOf(to);
    const line = place?.endLine ?? ROOT_LINE;
    const onLine = stepsOfLine(steps, line) ?? [];

    return line === ROOT_LINE
      ? onLine.map(({ type }) => type)
      : ["connect", ...onLine.map(({ type }) => type)];
  }

  private countActs(): number {
    return actions.flatMap((action) => actsOf(this.world.unipile, action)).length;
  }

  /** Begins the edit, if possible while a step is under way. */
  private async begin(isDuringStep: boolean): Promise<void> {
    const { world } = this;

    if (isDuringStep) {
      const change = leadStep.change.bind(leadStep);
      const spy = vi.spyOn(leadStep, "change").mockImplementationOnce(async (...args) => {
        await startEdit(world);
        return change(...args);
      });
      await this.pass(4);
      spy.mockRestore();
    }

    await startEdit(world);
  }

  /** Somebody accepts an invitation that is still open. */
  private async acceptOne(): Promise<void> {
    const open = await prisma.leadStep.findFirst({
      where: {
        answer: null,
        campaignId: this.world.campaign.campaignId,
        state: "done",
        type: "connect",
      },
    });
    const to = this.leads.find(({ lead }) => lead.id === open?.leadId);

    if (to !== undefined) {
      await acceptInvitation(this.world, to);
    }
  }
}

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("a sequence that is edited, whatever is changed (integration)", () => {
  it("rests from Edit to Done, and everybody gets each step of their way once", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(editArbitrary, { maxLength: 2, minLength: 1 }), async (edits) => {
        await closeSequenceWorld();
        const world = await openSequenceWorld({ copies: 2, crons: 2 });
        const edited = new EditedWorld(world);

        for (let brought = 0; brought < LEADS; brought += 1) {
          await edited.join();
        }

        await startSequence(world, firstSteps());
        await edited.pass(1);

        for (const edit of edits) {
          await edited.edit(edit);
        }

        await edited.finish();
        await expectEverybodyCountedOnce(world);

        for (const to of edited.leads) {
          await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
          expect(actsOn(world, to.person)).toEqual(await edited.expectedFor(to));
        }
      }),
      { endOnFailure: true, numRuns: RUNS, timeout: time.ONE_MINUTE },
    );
  }, 240_000);
});
