import { type LeadStep, LeadStepState } from "@huglead/db";
import type { LeadTurnDto } from "@huglead/shared/dtos";

export function turnOf({ answer, answerBy, dueAt, state, type }: LeadStep): LeadTurnDto | null {
  if (state === LeadStepState.waiting || state === LeadStepState.doing) {
    return { at: dueAt.toISOString(), isAsked: false, type };
  }

  return state === LeadStepState.done && answer === null && answerBy !== null
    ? { at: answerBy.toISOString(), isAsked: true, type }
    : null;
}
