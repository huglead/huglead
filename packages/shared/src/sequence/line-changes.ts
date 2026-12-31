import type { SequenceStep, SequenceWait } from "@huglead/storage-values";
import { ROOT_LINE } from "./reading.js";
import { isSplitStep } from "./steps.js";

type Steps = readonly SequenceStep[];

export function changeLine(
  steps: Steps,
  line: string,
  change: (steps: Steps) => SequenceStep[],
): SequenceStep[] {
  if (line === ROOT_LINE) {
    return change(steps);
  }

  return steps.map((step) =>
    isSplitStep(step)
      ? {
          ...step,
          side: step.id === line ? change(step.side) : changeLine(step.side, line, change),
        }
      : step,
  );
}

export function changeStep(
  steps: Steps,
  id: string,
  change: (step: SequenceStep) => SequenceStep,
): SequenceStep[] {
  return steps.map((step) => {
    if (step.id === id) {
      return change(step);
    }

    return isSplitStep(step) ? { ...step, side: changeStep(step.side, id, change) } : step;
  });
}

export function changeWait(steps: Steps, id: string, wait: SequenceWait): SequenceStep[] {
  return changeStep(steps, id, (step) => ({ ...step, wait }));
}
