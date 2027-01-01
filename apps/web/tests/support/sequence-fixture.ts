import type {
  LeadInSequenceDto,
  SequenceDto,
  SequenceLeadsDto,
  SequenceNumbersDto,
  SequencePeopleDto,
  SequencePersonDto,
} from "@huglead/shared/dtos";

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

export const NOWHERE: SequencePeopleDto = {
  accepted: {},
  all: 0,
  declined: {},
  ends: {},
  steps: {},
  stopped: 0,
};

export function sequenceFixture(sequence: Partial<SequenceDto> = {}): SequenceDto {
  return {
    canRedo: false,
    canUndo: false,
    isEditing: false,
    leads: NO_LEADS,
    newLeads: 0,
    passed: [],
    people: NOWHERE,
    sender: null,
    signedOut: [],
    status: "draft",
    steps: [],
    unavailable: [],
    version: 1,
    ...sequence,
  };
}

export function personFixture(person: Partial<SequencePersonDto> = {}): SequencePersonDto {
  return {
    company: "Kingsway Dental",
    companyLogoUrl: null,
    hasPerson: true,
    id: "5d0c7f0e-2b7c-4a0e-8a51-0d5f3a6b7c81",
    name: "Emil Quigley",
    photoUrl: null,
    role: "Clinic owner",
    ...person,
  };
}

export function leadInSequenceFixture(lead: Partial<LeadInSequenceDto> = {}): LeadInSequenceDto {
  return {
    endLine: null,
    enteredAt: "2026-12-19T09:00:00.000Z",
    events: [],
    lead: personFixture(),
    outcome: null,
    signal: null,
    stepId: null,
    turn: null,
    way: [],
    ...lead,
  };
}
