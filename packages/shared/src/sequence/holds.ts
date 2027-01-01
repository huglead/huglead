import type { LeadTurnDto, SequenceHold } from "../dtos/lead.dto.js";
import type { SequenceDto } from "../dtos/sequence.dto.js";
import { sequenceStepDefinitions } from "./steps.js";

type SequenceState = Pick<SequenceDto, "isEditing" | "signedOut" | "status" | "unavailable">;

/**
 * What a lead waits for besides the time. A paused sequence still takes an answer, and only what
 * comes behind it has to wait.
 */
export function holdOf(
  { at, isAsked, type }: LeadTurnDto,
  { isEditing, signedOut, status, unavailable }: SequenceState,
  now: number,
): SequenceHold | null {
  const { channel } = sequenceStepDefinitions[type];
  const mayBeAnswered = isAsked && Date.parse(at) > now;

  if (status === "paused" && !mayBeAnswered) {
    return "paused";
  }

  if (signedOut.includes(channel)) {
    return "signed_out";
  }

  if (unavailable.includes(channel)) {
    return "unavailable";
  }

  return isEditing && !mayBeAnswered ? "editing" : null;
}
