import type { SequenceDto, SequenceNumbersDto } from "@huglead/shared/dtos";

export const NOBODY: SequenceNumbersDto = {
  accepted: 0,
  contacted: 0,
  invited: 0,
  leads: 0,
  replied: 0,
};

export function sequenceFixture(sequence: Partial<SequenceDto> = {}): SequenceDto {
  return {
    canRedo: false,
    canUndo: false,
    sender: null,
    status: "draft",
    steps: [],
    version: 1,
    ...sequence,
  };
}
