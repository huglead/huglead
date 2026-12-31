import type { SequenceStep } from "@huglead/storage-values";
import { type SequencePlace, stepsOfLine } from "./reading.js";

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
