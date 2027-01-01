import type {
  LeadInSequenceDto,
  PeopleGroupDto,
  SequenceHold,
  SequenceOutcome,
  SequencePeopleGroup,
  SequenceStep,
  SequenceStepType,
} from "@huglead/shared/dtos";
import { entryOf } from "@huglead/shared/sequence";

/** The people behind a card or an end of the sequence. */
export type PeoplePlace = { all: "true" } | { end: string } | { step: string };

export const EVERYBODY: PeoplePlace = { all: "true" };

export const outcomeNames: Readonly<Record<SequenceOutcome, string>> = {
  declined: "Not accepted",
  done: "Finished",
  quiet: "No reply",
  replied: "Replied",
  skipped: "Skipped",
  stopped: "Stopped",
};

export const holdNames: Readonly<Record<SequenceHold, string>> = {
  editing: "After editing",
  paused: "Paused",
  signed_out: "Signed out",
  unavailable: "Interrupted",
};

export function placeKey(place: PeoplePlace): string {
  return Object.entries(place)
    .map(([kind, id]) => `${kind}:${id}`)
    .join();
}

export function placeOfLead({ endLine, stepId }: LeadInSequenceDto): PeoplePlace {
  if (stepId !== null) {
    return { step: stepId };
  }

  return endLine === null ? EVERYBODY : { end: endLine };
}

export function stepTypeAt(
  steps: readonly SequenceStep[],
  place: PeoplePlace,
): SequenceStepType | null {
  return "step" in place ? (entryOf(steps, place.step)?.step.type ?? null) : null;
}

export function waitingText(type: SequenceStepType | null): string {
  return type === "connect" ? "Waiting for an answer" : "Waiting for a reply";
}

/** The heading of a group, `null` when the list needs none. */
export function groupName(
  group: SequencePeopleGroup,
  type: SequenceStepType | null,
  isAlone: boolean,
): string | null {
  switch (group) {
    case "everybody":
      return null;
    case "next":
      return isAlone ? null : "Up next";
    case "waiting":
      return waitingText(type);
    default:
      return outcomeNames[group];
  }
}

type PeopleOfGroup = PeopleGroupDto["people"];

/** People move on between two pages, and nobody is listed twice. */
export function joinedPeople(pages: readonly PeopleOfGroup[]): PeopleOfGroup {
  return [...new Map(pages.flat().map((person) => [person.id, person])).values()];
}
