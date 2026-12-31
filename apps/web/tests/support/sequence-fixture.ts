import type { SequenceDto, SequenceLeadsDto, SequenceNumbersDto } from "@huglead/shared/dtos";

export const NOBODY: SequenceNumbersDto = {
  accepted: 0,
  contacted: 0,
  invited: 0,
  leads: 0,
  replied: 0,
};

export const NO_LEADS: SequenceLeadsDto = {
  best: null,
  checkedLeads: 0,
  knownFor: { company: 0, first_name: 0, job_title: 0, last_name: 0, sender_name: 0 },
  longest: { company: null, first_name: null, job_title: null, last_name: null, sender_name: null },
  senderName: null,
};

export function sequenceFixture(sequence: Partial<SequenceDto> = {}): SequenceDto {
  return {
    canRedo: false,
    canUndo: false,
    leads: NO_LEADS,
    newLeads: 0,
    people: { ends: {}, steps: {} },
    sender: null,
    signedOut: [],
    status: "draft",
    steps: [],
    unavailable: [],
    version: 1,
    ...sequence,
  };
}
