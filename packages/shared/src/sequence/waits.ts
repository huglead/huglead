import type { SequenceWait } from "@huglead/storage-values";
import { time } from "../constants/time.constant.js";

export type SequenceWaitUnit = SequenceWait["unit"];

export const longestWaits: Readonly<Record<SequenceWaitUnit, number>> = {
  days: 60,
  hours: 47,
  minutes: 59,
};

const UNIT_MS: Readonly<Record<SequenceWaitUnit, number>> = {
  days: time.ONE_DAY,
  hours: time.ONE_HOUR,
  minutes: time.ONE_MINUTE,
};

const EN_DASH = "\u2013";

export function waitFixed(n: number, unit: SequenceWaitUnit = "days"): SequenceWait {
  const min = Math.min(n, longestWaits[unit] - 1);
  return { kind: "fixed", max: min + 1, min, n, unit };
}

export function waitNothing(): SequenceWait {
  return { ...waitFixed(1), kind: "now" };
}

export function waitBetween(
  min: number,
  max: number,
  unit: SequenceWaitUnit = "days",
): SequenceWait {
  return { kind: "random", max, min, n: min, unit };
}

export function amountText(amount: number, unit: SequenceWaitUnit): string {
  return `${String(amount)} ${amount === 1 ? unit.slice(0, -1) : unit}`;
}

export function waitText({ kind, max, min, n, unit }: SequenceWait): string {
  switch (kind) {
    case "now":
      return "Right away";
    case "fixed":
      return amountText(n, unit);
    case "random":
      return `${String(min)}${EN_DASH}${String(max)} ${unit}`;
  }
}

export function waitInUnit(wait: SequenceWait, unit: SequenceWaitUnit): SequenceWait {
  const longest = longestWaits[unit];
  const min = Math.min(wait.min, longest - 1);

  return {
    ...wait,
    max: Math.max(min + 1, Math.min(wait.max, longest)),
    min,
    n: Math.min(wait.n, longest),
    unit,
  };
}

export function waitMs({ kind, max, min, n, unit }: SequenceWait, draw: number): number {
  switch (kind) {
    case "now":
      return 0;
    case "fixed":
      return n * UNIT_MS[unit];
    case "random":
      return Math.round((min + draw * (max - min)) * UNIT_MS[unit]);
  }
}
