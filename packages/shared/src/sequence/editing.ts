import type {
  ConnectSequenceStep,
  EmailSequenceStep,
  FollowUpSequenceStep,
  SequenceStep,
  SequenceStepType,
} from "@huglead/storage-values";
import { changeLine, changeStep, changeWait } from "./line-changes.js";
import { isShut, type LockedSteps, NOTHING_LOCKED, PASSED } from "./locks.js";
import { newStep } from "./new-steps.js";
import {
  contextAt,
  contextBelow,
  reasonAgainst,
  ROOT_LINE,
  type SequenceEntry,
  type SequencePlace,
  violationsOf,
  walkSequence,
} from "./reading.js";
import { sequenceLimits } from "./schema.js";
import { isSplitStep, sequenceStepTypes } from "./steps.js";
import { fitTexts, startingTexts } from "./texts.js";
import { waitFixed, waitNothing } from "./waits.js";

type Steps = readonly SequenceStep[];

type SettingsOf<Step extends SequenceStep> = Omit<Step, "id" | "side" | "type">;

export type SequenceStepSettings = Partial<
  SettingsOf<ConnectSequenceStep> & SettingsOf<EmailSequenceStep>
>;

export interface AddedStep {
  id: string;
  steps: SequenceStep[];
}

export interface RemovedSteps {
  count: number;
  steps: SequenceStep[];
}

const FULL = `A sequence has at most ${String(sequenceLimits.MAX_STEPS)} steps`;

export function isFirstPlace({ index, line }: SequencePlace): boolean {
  return line === ROOT_LINE && index === 0;
}

function isFull(steps: Steps): boolean {
  return walkSequence(steps).length >= sequenceLimits.MAX_STEPS;
}

function waitsLater(steps: Steps): Steps {
  const [first] = steps;
  return first?.wait.kind === "now" ? changeWait(steps, first.id, waitFixed(1)) : steps;
}

export function insertStep(steps: Steps, place: SequencePlace, type: SequenceStepType): AddedStep {
  const isFirst = isFirstPlace(place);
  const step = newStep(type, isFirst ? waitNothing() : waitFixed(1));
  const others = isFirst ? waitsLater(steps) : steps;

  return {
    id: step.id,
    steps: fitTexts(changeLine(others, place.line, (line) => line.toSpliced(place.index, 0, step))),
  };
}

export function choicesAt(
  steps: Steps,
  place: SequencePlace,
  locked: LockedSteps = NOTHING_LOCKED,
): SequenceStepType[] {
  const context = contextAt(steps, place);

  if (context === null || isFull(steps) || isShut(steps, place, locked)) {
    return [];
  }

  const violationCount = violationsOf(steps).length;

  return sequenceStepTypes.filter(
    (type) =>
      reasonAgainst(type, context) === null &&
      violationsOf(insertStep(steps, place, type).steps).length <= violationCount,
  );
}

function takeOut(steps: Steps, { index, line, step: { wait } }: SequenceEntry): SequenceStep[] {
  return changeLine(steps, line, (all) =>
    all
      .toSpliced(index, 1)
      .map((step, position) => (position === index ? { ...step, wait } : step)),
  );
}

function asEmail(steps: Steps, step: FollowUpSequenceStep, subject: string): SequenceStep[] {
  return changeStep(steps, step.id, () => ({ ...step, subject, type: "email" }));
}

function withoutNewViolations(steps: Steps, known: ReadonlySet<string>): Steps {
  const broken = walkSequence(steps).find(
    ({ context, step: { id, type } }) => !known.has(id) && reasonAgainst(type, context) !== null,
  );

  if (broken === undefined) {
    return steps;
  }

  const { step } = broken;

  return withoutNewViolations(
    step.type === "followup" ? asEmail(steps, step, startingTexts.subject) : takeOut(steps, broken),
    known,
  );
}

function passOnEmail(steps: Steps, { index, line, step }: SequenceEntry): Steps {
  if (step.type !== "email") {
    return steps;
  }

  const heir = walkSequence(steps)
    .filter((entry) => entry.line === line && entry.index >= index)
    .flatMap((entry) =>
      entry.step.type === "followup" && entry.context.threadId === null ? [entry.step] : [],
    )
    .at(0);

  return heir === undefined ? steps : asEmail(steps, heir, step.subject);
}

export function removeStep(steps: Steps, entry: SequenceEntry): RemovedSteps {
  const known = new Set(violationsOf(steps).map(({ id }) => id));
  const left = withoutNewViolations(passOnEmail(takeOut(steps, entry), entry), known);

  return { count: walkSequence(steps).length - walkSequence(left).length, steps: fitTexts(left) };
}

export function deleteCost(steps: Steps, entry: SequenceEntry): number {
  return removeStep(steps, entry).count;
}

function placeBelow({ index, line }: SequenceEntry): SequencePlace {
  return { index: index + 1, line };
}

export function duplicateReason(
  steps: Steps,
  entry: SequenceEntry,
  locked: LockedSteps = NOTHING_LOCKED,
): string | null {
  if (isShut(steps, placeBelow(entry), locked)) {
    return PASSED;
  }

  return isFull(steps) ? FULL : reasonAgainst(entry.step.type, contextBelow(entry));
}

export function duplicateStep(steps: Steps, entry: SequenceEntry): AddedStep {
  const { step } = entry;
  const place = placeBelow(entry);
  const id = crypto.randomUUID();
  const wait = step.wait.kind === "now" ? waitFixed(1) : step.wait;
  const copy = isSplitStep(step) ? { ...step, id, side: [], wait } : { ...step, id, wait };

  return {
    id,
    steps: fitTexts(changeLine(steps, place.line, (line) => line.toSpliced(place.index, 0, copy))),
  };
}

export function updateStep(
  steps: Steps,
  id: string,
  settings: SequenceStepSettings,
): SequenceStep[] {
  return changeStep(steps, id, (step) => ({ ...step, ...settings }));
}
