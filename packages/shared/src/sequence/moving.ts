import type { SequenceStep } from "@huglead/storage-values";
import { isFirstPlace } from "./editing.js";
import { changeLine, changeWait } from "./line-changes.js";
import { isLocked, isShut, type LockedSteps, NOTHING_LOCKED, PASSED } from "./locks.js";
import {
  ROOT_LINE,
  type SequenceEntry,
  type SequencePlace,
  violationsOf,
  walkSequence,
} from "./reading.js";
import { isSplitStep, sequenceStepDefinitions } from "./steps.js";
import { fitTexts } from "./texts.js";

type Steps = readonly SequenceStep[];

export interface LiftedStep {
  from: SequencePlace;
  rest: SequenceStep[];
  step: SequenceStep;
  violationCount: number;
}

export interface SequenceDrop extends SequencePlace {
  reason: string | null;
  steps: SequenceStep[];
}

export function liftStep(steps: Steps, { index, line, step }: SequenceEntry): LiftedStep {
  return {
    from: { index, line },
    rest: changeLine(steps, line, (all) => all.toSpliced(index, 1)),
    step,
    violationCount: violationsOf(steps).length,
  };
}

function isSamePlace(one: SequencePlace, other: SequencePlace): boolean {
  return one.line === other.line && one.index === other.index;
}

function withFirstTiming(steps: Steps, { from, step }: LiftedStep, place: SequencePlace): Steps {
  const wasFirst = isFirstPlace(from);
  const [first, second] = steps;
  const displaced = wasFirst ? step : second;

  return wasFirst !== isFirstPlace(place) &&
    first !== undefined &&
    first.wait.kind !== "now" &&
    displaced?.wait.kind === "now"
    ? changeWait(changeWait(steps, displaced.id, first.wait), first.id, displaced.wait)
    : steps;
}

export function placeStep(lifted: LiftedStep, { index, line }: SequencePlace): SequenceStep[] {
  const placed = changeLine(lifted.rest, line, (all) => all.toSpliced(index, 0, lifted.step));
  return fitTexts(withFirstTiming(placed, lifted, { index, line }));
}

function placesIn(steps: Steps): SequencePlace[] {
  const sides = walkSequence(steps).flatMap(({ step }) =>
    isSplitStep(step) ? [{ line: step.id, steps: step.side }] : [],
  );

  return [{ line: ROOT_LINE, steps }, ...sides].flatMap(({ line, steps: all }) =>
    Array.from({ length: all.length + 1 }, (_, index) => ({ index, line })),
  );
}

function reasonAgainstMove(steps: Steps, { step, violationCount }: LiftedStep): string | null {
  const violations = violationsOf(steps);
  const [first] = violations;

  if (first === undefined || violations.length <= violationCount) {
    return null;
  }

  const own = violations.find(({ id }) => id === step.id);

  return own === undefined
    ? `${sequenceStepDefinitions[first.type].name}: ${first.reason.charAt(0).toLowerCase()}${first.reason.slice(1)}`
    : own.reason;
}

export function placesOf(lifted: LiftedStep, locked: LockedSteps = NOTHING_LOCKED): SequenceDrop[] {
  const { from, rest, step } = lifted;
  const isStuck = isLocked(locked, step.id);

  return placesIn(rest).map((place) => {
    const steps = placeStep(lifted, place);
    const isPassed = !isSamePlace(place, from) && (isStuck || isShut(rest, place, locked));

    return { ...place, reason: isPassed ? PASSED : reasonAgainstMove(steps, lifted), steps };
  });
}
