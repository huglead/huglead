import { type LeadStep, LeadStepState } from "@huglead/db";
import type { LeadTurnDto } from "@huglead/shared/dtos";

/**
 * What a lead waits for on their step: for the step itself, for an answer to it, or for nothing at
 * all when it is over and only the sequence has to go on.
 */
export function turnOf({ answer, answerBy, dueAt, state, type }: LeadStep): LeadTurnDto | null {
  if (state === LeadStepState.waiting || state === LeadStepState.doing) {
    return { at: dueAt.toISOString(), isAsked: false, type };
  }

  return state === LeadStepState.done && answer === null && answerBy !== null
    ? { at: answerBy.toISOString(), isAsked: true, type }
    : null;
}
