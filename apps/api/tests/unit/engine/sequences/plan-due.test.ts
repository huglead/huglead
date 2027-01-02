import type { PlannedStep, SequenceStepType, TakenPlace } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { sequenceDailyLimits } from "@huglead/shared/sequence";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { planDue, type StepToPlan } from "../../../../src/engine/sequences/plan-due.js";

const NOW = new Date("2026-12-28T12:00:00.000Z");
const PACE_MS = 75 * time.ONE_SECOND;
const TYPES = ["connect", "follow", "like", "visit", "withdraw"] as const;

function after(ms: number): Date {
  return new Date(NOW.getTime() + ms);
}

function stepToPlan(id: number, change: Partial<StepToPlan> = {}): StepToPlan {
  return {
    arrivedAt: NOW,
    dueAt: change.waitsUntil ?? NOW,
    id: `step-${String(id).padStart(3, "0")}`,
    score: 80,
    timeZone: "Europe/Berlin",
    type: "visit",
    waitsUntil: NOW,
    ...change,
  };
}

function plan(
  steps: readonly StepToPlan[],
  { now = NOW, random = () => 0.5, taken = [] as readonly TakenPlace[] } = {},
) {
  const nextRunAt = new Date(now.getTime() + time.FIVE_MINUTES);
  const { later, next } = planDue({ nextRunAt, now, random, steps, taken });
  const times = new Map([...later, ...next].map(({ dueAt, id }) => [id, dueAt.getTime()]));

  return {
    later,
    next,
    timeOf: ({ dueAt, id }: StepToPlan) => times.get(id) ?? dueAt.getTime(),
  };
}

const randomArbitrary = fc
  .infiniteStream(fc.double({ max: 1, maxExcluded: true, min: 0, noNaN: true }))
  .map((draws) => () => {
    const { value } = draws.next();
    return value;
  });

const stepsArbitrary = fc
  .array(
    fc.record({
      arrivedAgo: fc.integer({ max: 5000, min: 0 }),
      plannedAfter: fc.oneof(fc.constant(0), fc.integer({ max: 20_000, min: 0 })),
      score: fc.integer({ max: 100, min: 0 }),
      timeZone: fc.constantFrom("America/New_York", "Asia/Kolkata", "Europe/Berlin"),
      type: fc.constantFrom<SequenceStepType[]>(...TYPES),
      waitsFor: fc.oneof(
        { arbitrary: fc.integer({ max: 0, min: -3000 }), weight: 3 },
        fc.integer({ max: 3000, min: 0 }),
      ),
    }),
    { maxLength: 70 },
  )
  .map((all) =>
    all.map(({ arrivedAgo, plannedAfter, waitsFor, ...step }, id) =>
      stepToPlan(id, {
        ...step,
        arrivedAt: after(-arrivedAgo * time.ONE_MINUTE),
        dueAt: after((waitsFor + plannedAfter) * time.ONE_MINUTE),
        waitsUntil: after(waitsFor * time.ONE_MINUTE),
      }),
    ),
  );

const takenArbitrary = fc
  .array(fc.record({ minutes: fc.integer({ max: 90, min: 5 }), type: fc.constantFrom(...TYPES) }), {
    maxLength: 40,
  })
  .map((all) => {
    const counts = new Map<string, number>();
    let at = 0;

    return all.flatMap<TakenPlace>(({ minutes, type }) => {
      at += minutes * time.ONE_MINUTE;
      const count = (counts.get(type) ?? 0) + 1;
      counts.set(type, count);

      return at >= time.ONE_DAY || count > sequenceDailyLimits[type].count
        ? []
        : [{ at: after(-at), type }];
    });
  });

function mostWithin(ms: number, times: readonly number[]): number {
  return Math.max(
    0,
    ...times.map((from) => times.filter((at) => at >= from && at < from + ms).length),
  );
}

describe("planDue", () => {
  it("sends nothing before its wait is over, and keeps the pace of an account", () => {
    fc.assert(
      fc.property(stepsArbitrary, takenArbitrary, randomArbitrary, (steps, taken, random) => {
        const { timeOf } = plan(steps, { random, taken });

        for (const step of steps) {
          expect(timeOf(step)).toBeGreaterThanOrEqual(
            Math.max(step.waitsUntil.getTime(), NOW.getTime()),
          );
        }

        const planned = steps.map(timeOf);
        const all = [...planned, ...taken.map(({ at }) => at.getTime())].toSorted(
          (one, other) => one - other,
        );
        const gaps = all.slice(1).map((at, index) => at - (all[index] ?? 0));

        expect(Math.min(PACE_MS, ...gaps)).toBe(PACE_MS);
        expect(mostWithin(time.FIVE_MINUTES, all)).toBeLessThanOrEqual(3);
      }),
    );
  });

  it("stays within every limit in any 24 hours, with what was done by hand", () => {
    fc.assert(
      fc.property(stepsArbitrary, takenArbitrary, randomArbitrary, (steps, taken, random) => {
        const { timeOf } = plan(steps, { random, taken });

        for (const type of TYPES) {
          const times = [
            ...steps.filter((step) => step.type === type).map(timeOf),
            ...taken.filter((place) => place.type === type).map(({ at }) => at.getTime()),
          ];

          expect(mostWithin(time.ONE_DAY, times)).toBeLessThanOrEqual(
            sequenceDailyLimits[type].count,
          );
        }
      }),
    );
  });

  it("changes nothing when it is made again", () => {
    fc.assert(
      fc.property(stepsArbitrary, takenArbitrary, randomArbitrary, (steps, taken, random) => {
        const { timeOf } = plan(steps, { random, taken });
        const planned = steps.map((step) => ({ ...step, dueAt: new Date(timeOf(step)) }));
        const again = plan(planned, { random, taken });

        expect(again.later).toEqual([]);
        expect(planned.map(again.timeOf)).toEqual(planned.map(({ dueAt }) => dueAt.getTime()));
      }),
    );
  });

  it("lets whoever has waited longest go first, then the better lead", () => {
    fc.assert(
      fc.property(stepsArbitrary, randomArbitrary, (steps, random) => {
        const due = steps.map((step) => ({
          ...step,
          dueAt: NOW,
          type: "visit" as const,
          waitsUntil: NOW,
        }));
        const { timeOf } = plan(due, { random });
        const inOrder = due.toSorted(
          (one, other) =>
            one.arrivedAt.getTime() - other.arrivedAt.getTime() ||
            other.score - one.score ||
            one.id.localeCompare(other.id),
        );

        expect(inOrder.map(timeOf)).toEqual(
          inOrder.map(timeOf).toSorted((one, other) => one - other),
        );
      }),
    );
  });

  it("hands out three now, and the rest when they are due", () => {
    const steps = Array.from({ length: 5 }, (_, id) => stepToPlan(id));
    const { later, next } = plan(steps);
    const at = (step: PlannedStep) => (step.dueAt.getTime() - NOW.getTime()) / time.ONE_SECOND;

    expect(next.map(({ id }) => id)).toEqual(steps.slice(0, 3).map(({ id }) => id));
    expect(next.map(at)).toEqual([0, 90, 180]);
    expect(later.map(at)).toEqual([300, 390]);
  });

  it("leaves a step alone that has time, and hands out one that is due before the next run", () => {
    const early = stepToPlan(1, { waitsUntil: after(time.FIVE_MINUTES - 1) });
    const late = stepToPlan(2, { waitsUntil: after(time.FIVE_MINUTES) });

    expect(plan([early])).toMatchObject({
      later: [],
      next: [{ dueAt: early.dueAt, id: early.id }],
    });
    expect(plan([late])).toMatchObject({ later: [], next: [] });
  });

  it("leaves no spare time where the next step is already planned", () => {
    const [first, between, last] = [
      stepToPlan(1, { arrivedAt: after(-2) }),
      stepToPlan(2),
      stepToPlan(3, { arrivedAt: after(-1), waitsUntil: after(2 * PACE_MS) }),
    ];
    const { timeOf } = plan([first, between, last]);

    expect([first, between, last].map((step) => timeOf(step) - NOW.getTime())).toEqual([
      0,
      PACE_MS,
      2 * PACE_MS,
    ]);
  });

  it("starts again in the morning with the places of yesterday, ten minutes apart", () => {
    const yesterday = Array.from({ length: 10 }, (_, index) => ({
      at: after(-time.ONE_DAY + time.ONE_HOUR + index * 2 * time.ONE_MINUTE),
      type: "connect" as const,
    }));
    const evening = after(-13 * time.ONE_HOUR);
    const steps = Array.from({ length: 3 }, (_, id) => stepToPlan(id, { type: "connect" }));

    const today = plan(steps, { taken: yesterday });
    expect(steps.map((step) => new Date(today.timeOf(step)).toISOString())).toEqual([
      "2026-12-28T13:00:00.000Z",
      "2026-12-28T13:11:00.000Z",
      "2026-12-28T13:22:00.000Z",
    ]);

    const taken = yesterday.map(({ type }, index) => ({
      at: new Date(evening.getTime() + index * 2 * time.ONE_MINUTE),
      type,
    }));
    const tomorrow = plan(steps, { taken });
    expect(steps.map((step) => new Date(tomorrow.timeOf(step)).toISOString())).toEqual([
      "2026-12-29T08:00:00.000Z",
      "2026-12-29T08:11:00.000Z",
      "2026-12-29T08:22:00.000Z",
    ]);
  });

  it("moves steps up when others are gone, and never back", () => {
    fc.assert(
      fc.property(
        stepsArbitrary,
        takenArbitrary,
        randomArbitrary,
        fc.infiniteStream(fc.boolean()),
        (steps, taken, random, stays) => {
          const visits = steps.map((step) => ({
            ...step,
            dueAt: NOW,
            timeZone: "Europe/Berlin",
            type: "visit" as const,
            waitsUntil: NOW,
          }));
          const before = plan(visits, { random, taken });
          const left = visits
            .filter(() => stays.next().value)
            .map((step) => ({ ...step, dueAt: new Date(before.timeOf(step)) }));
          const now = plan(left, { random, taken });

          for (const step of left) {
            expect(now.timeOf(step)).toBeLessThanOrEqual(step.dueAt.getTime());
          }
        },
      ),
    );
  });

  it("gives the places of 130 leads who are gone to the three behind them", () => {
    const steps = Array.from({ length: 133 }, (_, id) =>
      stepToPlan(id, { arrivedAt: after(id < 130 ? -time.ONE_HOUR : 0) }),
    );
    const { timeOf } = plan(steps);
    const behind = steps.slice(130).map((step) => ({ ...step, dueAt: new Date(timeOf(step)) }));
    expect(Math.min(...behind.map(timeOf))).toBeGreaterThan(after(2 * time.ONE_DAY).getTime());

    const { later, next } = plan(behind);
    expect(next.map(({ dueAt }) => dueAt)).toEqual([NOW, after(90_000), after(180_000)]);
    expect(later).toEqual([]);
  });

  it("keeps freed places ten minutes apart and off the night, however often it is made", () => {
    fc.assert(
      fc.property(
        fc.integer({ max: 23, min: 0 }),
        fc.array(fc.integer({ max: 40, min: 0 }), { maxLength: 12, minLength: 12 }),
        randomArbitrary,
        (hour, delays, random) => {
          const start = after((hour - 12) * time.ONE_HOUR);
          const { count } = sequenceDailyLimits.connect;
          let steps = Array.from({ length: 3 * count }, (_, id) =>
            stepToPlan(id, { arrivedAt: start, type: "connect", waitsUntil: start }),
          );
          const taken: TakenPlace[] = [];

          for (let run = 0; steps.length > 0 && run < 6 * 288; run += 1) {
            const now = new Date(start.getTime() + run * time.FIVE_MINUTES);
            const { next, timeOf } = plan(steps, { now, random, taken });

            for (const { dueAt } of next) {
              const lateBy = (delays[taken.length % delays.length] ?? 0) * time.ONE_SECOND;
              taken.push({ at: new Date(dueAt.getTime() + lateBy), type: "connect" });
            }

            steps = steps
              .filter(({ id }) => !next.some((step) => step.id === id))
              .map((step) => ({ ...step, dueAt: new Date(timeOf(step)) }));
          }

          const times = taken.map(({ at }) => at.getTime());
          const freed = times.slice(count);
          const gaps = freed.slice(1).map((at, index) => at - (freed[index] ?? 0));

          expect(steps).toEqual([]);
          expect(mostWithin(time.ONE_DAY, times)).toBe(count);
          expect(Math.min(...gaps)).toBeGreaterThanOrEqual(time.TEN_MINUTES);
          expect(freed.filter((at) => new Date(at).getUTCHours() < 8)).toEqual([]);
        },
      ),
      { numRuns: 20 },
    );
  });

  it("counts emails and follow-ups together, and nothing else", () => {
    const taken = Array.from({ length: sequenceDailyLimits.email.count }, (_, index) => ({
      at: after(-time.ONE_HOUR - index * 2 * time.ONE_MINUTE),
      type: "email" as const,
    }));
    const [followUp, visit] = [stepToPlan(1, { type: "followup" }), stepToPlan(2)];
    const { timeOf } = plan([followUp, visit], { taken });

    expect(timeOf(followUp)).toBeGreaterThan(after(12 * time.ONE_HOUR).getTime());
    expect(timeOf(visit)).toBe(NOW.getTime());
  });
});
