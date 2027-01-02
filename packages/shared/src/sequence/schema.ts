import {
  type SequenceStep,
  SequenceStepShapesSchema,
  type SequenceWait,
} from "@huglead/storage-values";
import { violationsOf, walkSequence } from "./reading.js";
import { isSplitStep, sequenceStepDefinitions } from "./steps.js";
import { longestWaits } from "./waits.js";

export const sequenceLimits = {
  MAX_BYTES: 500_000,
  MAX_DAYS_FOR_AN_ANSWER: 30,
  MAX_HTML_LENGTH: 50_000,
  MAX_STEPS: 40,
  MAX_TEXT_LENGTH: { comment: 1000, email: 2000, message: 1000, note: 200, subject: 100 },
  SAVED_TEXT_FACTOR: 5,
} as const;

interface SavedText {
  limit: number;
  text: string;
}

function textsOf(step: SequenceStep): SavedText[] {
  const { MAX_TEXT_LENGTH: limits } = sequenceLimits;

  switch (step.type) {
    case "connect":
      return [{ limit: limits.note, text: step.text }];
    case "comment":
    case "message":
      return [{ limit: limits[step.type], text: step.text }];
    case "email":
      return [
        { limit: limits.email, text: step.text },
        { limit: limits.subject, text: step.subject },
      ];
    case "followup":
      return [{ limit: limits.email, text: step.text }];
    default:
      return [];
  }
}

function htmlLengthOf(step: SequenceStep): number {
  return "html" in step ? (step.html?.length ?? 0) : 0;
}

function isPossibleWait({ max, min, n, unit }: SequenceWait): boolean {
  const longest = longestWaits[unit];
  return n <= longest && min < max && max <= longest;
}

function problemsOf(step: SequenceStep): string[] {
  return [
    isPossibleWait(step.wait) ? null : "waits for an impossible time",
    isSplitStep(step) && step.within > sequenceLimits.MAX_DAYS_FOR_AN_ANSWER
      ? "waits too long for an answer"
      : null,
    textsOf(step).some(({ limit, text }) => text.length > limit * sequenceLimits.SAVED_TEXT_FACTOR)
      ? "has a text that is far too long"
      : null,
    htmlLengthOf(step) > sequenceLimits.MAX_HTML_LENGTH ? "has too much HTML" : null,
  ].filter((problem) => problem !== null);
}

export const SequenceStepsSchema = SequenceStepShapesSchema.superRefine((steps, context) => {
  const all = walkSequence(steps).map(({ step }) => step);
  const refuse = (message: string) => context.addIssue({ code: "custom", message });

  if (all.length > sequenceLimits.MAX_STEPS) {
    refuse(`A sequence has at most ${String(sequenceLimits.MAX_STEPS)} steps`);
  }

  if (new TextEncoder().encode(JSON.stringify(steps)).length > sequenceLimits.MAX_BYTES) {
    refuse(`A sequence has at most ${String(sequenceLimits.MAX_BYTES)} bytes`);
  }

  if (new Set(all.map(({ id }) => id)).size < all.length) {
    refuse("Every step needs an id of its own");
  }

  for (const step of all) {
    for (const problem of problemsOf(step)) {
      refuse(`${sequenceStepDefinitions[step.type].name} ${problem}`);
    }
  }

  for (const { reason, type } of violationsOf(steps)) {
    refuse(`${sequenceStepDefinitions[type].name} can't stand there: ${reason}`);
  }
});
