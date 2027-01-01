import { errors } from "@huglead/shared/constants";
import type { SequenceStatus, SequenceSummaryDto } from "@huglead/shared/dtos";
import { PASSED } from "@huglead/shared/sequence";
import { ApiError } from "./api-response";

interface SequenceChip {
  color: "accent" | "danger" | "neutral" | "success" | "warning";
  isLive: boolean;
  label: string;
}

export interface SequenceNumber {
  count: number | null;
  label: string;
  share: number | null;
}

export const OUTDATED_TEXT = "Somebody else changed the steps. This is the newest version.";
export const STARTED_TEXT = "Somebody else started it already.";
export const EDITING_TEXT = "Sending waits while you edit.";
const DONE_TEXT = "Somebody else is done editing.";

export type HeldChannels = Readonly<Pick<SequenceSummaryDto, "signedOut" | "unavailable">>;

export const NOTHING_HELD: HeldChannels = { signedOut: [], unavailable: [] };

type CampaignSummary = Omit<SequenceSummaryDto, "campaignId">;

const NOT_PICKED: CampaignSummary = {
  channels: [],
  isEditing: false,
  numbers: { accepted: 0, contacted: 0, invited: 0, leads: 0, replied: 0 },
  status: null,
  ...NOTHING_HELD,
};

const CHIPS: Readonly<Record<SequenceStatus, SequenceChip>> = {
  draft: { color: "neutral", isLive: false, label: "Draft" },
  paused: { color: "warning", isLive: false, label: "Paused" },
  running: { color: "success", isLive: true, label: "Running" },
};

const EDITING: SequenceChip = { color: "accent", isLive: false, label: "Editing" };
const INTERRUPTED: SequenceChip = { color: "danger", isLive: false, label: "Interrupted" };
const SIGNED_OUT: SequenceChip = { ...INTERRUPTED, label: "Signed out" };

export function sequenceChip(
  status: SequenceStatus | null,
  isEditing: boolean,
  { signedOut, unavailable }: HeldChannels,
): SequenceChip {
  if (isEditing) {
    return EDITING;
  }

  if (status === "running" && signedOut.length > 0) {
    return SIGNED_OUT;
  }

  return status === "running" && unavailable.length > 0 ? INTERRUPTED : CHIPS[status ?? "draft"];
}

export function sequenceSummaryOf(
  summaries: readonly SequenceSummaryDto[],
  campaignId: string | null,
): CampaignSummary {
  return summaries.find((summary) => summary.campaignId === campaignId) ?? NOT_PICKED;
}

function shareOf(count: number, everybody: number): number | null {
  return count === 0 || everybody === 0 ? null : Math.round((count / everybody) * 100);
}

export function sequenceNumbers({
  channels,
  numbers: { accepted, contacted, invited, leads, replied },
}: Pick<CampaignSummary, "channels" | "numbers">): SequenceNumber[] {
  return [
    { count: leads, label: "Leads", share: null },
    { count: contacted, label: "Contacted", share: null },
    channels.includes("linkedin")
      ? { count: accepted, label: "Accepted", share: shareOf(accepted, invited) }
      : { count: null, label: "Accepted", share: null },
    { count: replied, label: "Replied", share: shareOf(replied, contacted) },
  ];
}

/** Why the steps on this page are old, or `null` when saving them failed for another reason. */
export function outdatedText(error: unknown, wasEditing: boolean): string | null {
  switch (error instanceof ApiError ? error.message : null) {
    case errors.SEQUENCE_CHANGED:
      return OUTDATED_TEXT;
    case errors.SEQUENCE_STARTED:
      return wasEditing ? DONE_TEXT : STARTED_TEXT;
    case errors.SEQUENCE_STEP_PASSED:
      return `${PASSED}.`;
    default:
      return null;
  }
}
