import type { SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import {
  insertStep,
  ROOT_LINE,
  type SequencePlace,
  stepsOfLine,
  updateStep,
} from "@huglead/shared/sequence";

type SequenceWait = SequenceStep["wait"];

export const RIGHT_AWAY: SequenceWait = { kind: "now", max: 2, min: 1, n: 1, unit: "days" };

/** The longest values of a lead's details, for texts that use none of the others. */
export const NO_VALUES = {
  company: null,
  first_name: "Odalys",
  job_title: null,
  last_name: "Renner",
  sender_name: "Ada Lovelace",
};

export function waitOf(n: number, unit: SequenceWait["unit"] = "days"): SequenceWait {
  return { kind: "fixed", max: n + 1, min: n, n, unit };
}

export function addStep(
  steps: readonly SequenceStep[],
  type: SequenceStepType,
  { line = ROOT_LINE, wait = RIGHT_AWAY }: { line?: string; wait?: SequenceWait } = {},
): { id: string; steps: SequenceStep[] } {
  const place: SequencePlace = { index: stepsOfLine(steps, line)?.length ?? 0, line };
  const { id, steps: longer } = insertStep(steps, place, type);

  return { id, steps: updateStep(longer, id, { wait }) };
}

export function stepsRightAway(...types: SequenceStepType[]): SequenceStep[] {
  return types.reduce<SequenceStep[]>((steps, type) => addStep(steps, type).steps, []);
}

export function idAt(steps: readonly SequenceStep[], index: number): string {
  const step = steps[index];

  if (step === undefined) {
    throw new Error(`There is no step ${String(index)}`);
  }

  return step.id;
}
