import { type LeadStep, LeadStepState } from "@huglead/db";
import type { LeadTurnDto } from "@huglead/shared/dtos";

/** What a lead waits for on their step: for the step itself, or for an answer to it. */
export function turnOf({ answer, answerBy, dueAt, state, type }: LeadStep): LeadTurnDto {
  const askedUntil = state === LeadStepState.done && answer === null ? answerBy : null;

  return {
    type,
    isAsked: askedUntil !== null,
    at: (askedUntil ?? dueAt).toISOString(),
  };
}
