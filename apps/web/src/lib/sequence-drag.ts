import type { SequenceStep } from "@huglead/shared/dtos";
import {
  liftStep,
  placesOf,
  sequenceStepDefinitions,
  walkSequence,
  type LockedSteps,
  type SequenceDrop,
  type SequenceEntry,
  type SequencePlace,
} from "@huglead/shared/sequence";
import { layoutSequence, type MeasureText } from "./sequence-layout";

interface Point {
  x: number;
  y: number;
}

export interface DropSpot extends Point, SequenceDrop {
  height: number;
}

export interface HeldStep {
  from: SequencePlace;
  id: string;
  name: string;
  order: readonly string[];
  reason: string | null;
  spot: DropSpot;
  spots: readonly DropSpot[];
}

const SIDEWAYS = 0.8;
const OTHER_LINE = 24;
const EDGE = 48;
const FASTEST = 12;
const EDGE_STEPS = 4;

function isSamePlace(one: SequencePlace, other: SequencePlace): boolean {
  return one.line === other.line && one.index === other.index;
}

export function holdStep(
  steps: readonly SequenceStep[],
  entry: SequenceEntry,
  locked: LockedSteps,
  measureText: MeasureText,
): HeldStep | null {
  const { id, type } = entry.step;
  const spots = placesOf(liftStep(steps, entry), locked).flatMap((drop) =>
    layoutSequence(drop.steps, measureText)
      .steps.filter((placed) => placed.entry.step.id === id)
      .map(({ height, x, y }) => ({ ...drop, height, x, y: y + height / 2 })),
  );
  const spot = spots.find((other) => isSamePlace(other, entry));

  return spot === undefined
    ? null
    : {
        from: { index: entry.index, line: entry.line },
        id,
        name: sequenceStepDefinitions[type].name,
        order: walkSequence(steps).map(({ step }) => step.id),
        reason: null,
        spot,
        spots,
      };
}

export function movedTo(held: HeldStep, spot: DropSpot): HeldStep {
  if (spot.reason !== null) {
    return held.reason === spot.reason ? held : { ...held, reason: spot.reason };
  }

  return held.reason === null && isSamePlace(held.spot, spot)
    ? held
    : { ...held, reason: null, spot };
}

export function hasMoved({ from, spot }: HeldStep): boolean {
  return !isSamePlace(from, spot);
}

export function nearestSpot({ from, spot, spots }: HeldStep, { x, y }: Point): DropSpot {
  const distanceTo = (other: DropSpot): number =>
    Math.hypot((other.x - x) * SIDEWAYS, other.y - y) + (other.line === from.line ? 0 : OTHER_LINE);

  return spots.reduce(
    (nearest, other) => (distanceTo(other) < distanceTo(nearest) ? other : nearest),
    spot,
  );
}

export function nextSpot({ spot, spots }: HeldStep, by: -1 | 1): DropSpot | null {
  const free = spots.filter(({ reason }) => reason === null);
  return free[free.findIndex((other) => isSamePlace(other, spot)) + by] ?? null;
}

export function placeText({ name, spot: { index, line, steps } }: HeldStep): string {
  const count = walkSequence(steps).filter((entry) => entry.line === line).length;
  return `${name}, place ${String(index + 1)} of ${String(count)}.`;
}

export function edgeSpeed(at: number, from: number, to: number): number {
  if (at < from + EDGE) {
    return -Math.min(FASTEST, (from + EDGE - at) / EDGE_STEPS);
  }

  return at > to - EDGE ? Math.min(FASTEST, (at - to + EDGE) / EDGE_STEPS) : 0;
}
