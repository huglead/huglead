import type { PlannableStep, PlannedStep, SequenceStepType, TakenPlace } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { sequenceDailyLimits } from "@huglead/shared/sequence";
import { fromNineOClock } from "./nine-oclock.js";

export type StepToPlan = Pick<
  PlannableStep,
  "arrivedAt" | "dueAt" | "id" | "score" | "timeZone" | "type" | "waitsUntil"
>;

interface DueInput {
  nextRunAt: Date;
  now: Date;
  random: () => number;
  steps: readonly StepToPlan[];
  taken: readonly TakenPlace[];
}

interface DuePlan {
  later: PlannedStep[];
  next: PlannedStep[];
}

/** At most `count` steps in any span, and up to `spareMs` more before the next one. */
interface Spacing {
  count: number;
  spanMs: number;
  spareMs: number;
  times: readonly number[];
}

interface Slot {
  at: number;
  spareMs: number;
}

const PACE = { count: 3, spanMs: time.FIVE_MINUTES, spareMs: 0 };
const APART = { count: 1, spanMs: 75 * time.ONE_SECOND, spareMs: time.THIRTY_SECONDS };
const FREED_APART = { count: 1, spanMs: time.TEN_MINUTES, spareMs: 2 * time.ONE_MINUTE };

/** A step whose place comes sooner than this stays where it is, so that a plan holds still. */
const MOVES_UP_BY_MS = FREED_APART.spareMs;

function byAgeAndScore(one: StepToPlan, other: StepToPlan): number {
  return (
    one.arrivedAt.getTime() - other.arrivedAt.getTime() ||
    other.score - one.score ||
    one.id.localeCompare(other.id)
  );
}

/** How many of the sorted times are not later than `at`. */
function countUntil(times: readonly number[], at: number): number {
  let from = 0;
  let to = times.length;

  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    const other = times[middle];

    if (other !== undefined && other <= at) {
      from = middle + 1;
    } else {
      to = middle;
    }
  }

  return from;
}

function freeAgainAt(at: number, { count, spanMs, times }: Spacing): number {
  let free = at;

  for (let index = countUntil(times, at - spanMs); ; index += 1) {
    const [first, last] = [times[index], times[index + count - 1]];

    if (first === undefined || last === undefined || last - free >= spanMs) {
      return free;
    }

    if (Math.max(last, free) - Math.min(first, free) < spanMs) {
      free = first + spanMs;
    }
  }
}

/** Whether no place was free at some moment from `since` to `at`. */
function wasFull({ count, spanMs, times }: Spacing, since: number, at: number): boolean {
  for (let index = countUntil(times, since - spanMs); ; index += 1) {
    const [first, last] = [times[index], times[index + count - 1]];

    if (first === undefined || last === undefined || last > at) {
      return false;
    }

    if (last - first < spanMs) {
      return true;
    }
  }
}

function insert(times: number[], at: number): void {
  times.splice(countUntil(times, at), 0, at);
}

class Timetable {
  private readonly all: number[] = [];

  private readonly ofLimit = new Map<string, number[]>();

  private readonly random: () => number;

  public constructor(random: () => number) {
    this.random = random;
  }

  public take(at: number, type: SequenceStepType): void {
    insert(this.all, at);
    insert(this.timesOf(type), at);
  }

  /** Keeps to the time that was planned before, unless the step can go sooner by now. */
  public timeFor(step: StepToPlan, now: number): number {
    const from = Math.max(step.waitsUntil.getTime(), now);
    const planned = step.dueAt.getTime();
    const { at, spareMs } = this.firstSlot(step, from);
    const isKept = planned >= at && planned - at <= MOVES_UP_BY_MS;
    const wished = isKept ? planned : at + Math.round(this.random() * spareMs);

    return this.nextSlot(step, wished).at === wished ? wished : at;
  }

  private firstSlot(step: StepToPlan, from: number): Slot {
    let slot: Slot = { at: from, spareMs: 0 };
    let next = this.nextSlot(step, from);

    while (next.at > slot.at) {
      slot = next;
      next = this.nextSlot(step, slot.at);
    }

    return slot;
  }

  /** Whoever a full limit held back goes from 9:00 on, further apart than the others. */
  private nextSlot({ timeZone, type, waitsUntil }: StepToPlan, at: number): Slot {
    const times = this.timesOf(type);
    const { count } = sequenceDailyLimits[type];
    const limit: Spacing = { count, spanMs: time.ONE_DAY, spareMs: 0, times };
    const isHeld = wasFull(limit, Math.max(waitsUntil.getTime(), at - time.ONE_DAY), at);
    const spacings: Spacing[] = [
      limit,
      { ...PACE, times: this.all },
      { ...APART, times: this.all },
      ...(isHeld ? [{ ...FREED_APART, times }] : []),
    ];
    const slots = spacings.map((spacing) => ({
      at: freeAgainAt(at, spacing),
      spareMs: spacing.spareMs,
    }));
    const start: Slot = { at: isHeld ? fromNineOClock(at, timeZone) : at, spareMs: 0 };

    return slots.reduce((latest, slot) => (slot.at > latest.at ? slot : latest), start);
  }

  private timesOf(type: SequenceStepType): number[] {
    const { name } = sequenceDailyLimits[type];
    const times = this.ofLimit.get(name) ?? [];
    this.ofLimit.set(name, times);

    return times;
  }
}

export function planDue({ nextRunAt, now, random, steps, taken }: DueInput): DuePlan {
  const timetable = new Timetable(random);
  const plan: DuePlan = { later: [], next: [] };

  for (const { at, type } of taken) {
    timetable.take(at.getTime(), type);
  }

  for (const step of steps.toSorted(byAgeAndScore)) {
    const dueAt = step.dueAt.getTime();
    const at = timetable.timeFor(step, now.getTime());
    timetable.take(at, step.type);

    if (at < nextRunAt.getTime()) {
      plan.next.push({ dueAt: new Date(at), id: step.id });
    } else if (at !== dueAt) {
      plan.later.push({ dueAt: new Date(at), id: step.id });
    }
  }

  return plan;
}
