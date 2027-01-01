import type { SequenceStep } from "@huglead/storage-values";
import { entryOf, type SequencePlace, stepsOfLine, walkSequence } from "./reading.js";

export type LockedSteps = ReadonlySet<string>;

export const NOTHING_LOCKED: LockedSteps = new Set();

export const PASSED = "Leads already came through here";

export function isLocked(locked: LockedSteps, id: string): boolean {
  return locked.has(id);
}

export function isShut(
  steps: readonly SequenceStep[],
  { index, line }: SequencePlace,
  locked: LockedSteps,
): boolean {
  const below = stepsOfLine(steps, line)?.slice(index);
  return below?.some(({ id }) => isLocked(locked, id)) ?? false;
}

/** The steps that stand somewhere else after a change, or nowhere any more. */
export function displacedSteps(
  before: readonly SequenceStep[],
  after: readonly SequenceStep[],
): string[] {
  return walkSequence(before).flatMap(({ index, line, step: { id, type } }) => {
    const now = entryOf(after, id);
    const isInPlace = now?.index === index && now.line === line && now.step.type === type;

    return isInPlace ? [] : [id];
  });
}
