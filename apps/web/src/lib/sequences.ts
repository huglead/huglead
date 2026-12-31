import { httpStatus } from "@huglead/shared/constants";
import type { SequenceStatus, SequenceSummaryDto } from "@huglead/shared/dtos";
import { ApiError } from "./api-response";

interface SequenceChip {
  color: "neutral" | "success" | "warning";
  isLive: boolean;
  label: string;
}

export interface SequenceNumber {
  count: number | null;
  label: string;
  share: number | null;
}

type CampaignSummary = Omit<SequenceSummaryDto, "campaignId">;

const NOT_PICKED: CampaignSummary = {
  channels: [],
  numbers: { accepted: 0, contacted: 0, invited: 0, leads: 0, replied: 0 },
  status: null,
};

const CHIPS: Readonly<Record<SequenceStatus, SequenceChip>> = {
  draft: { color: "neutral", isLive: false, label: "Draft" },
  paused: { color: "warning", isLive: false, label: "Paused" },
  running: { color: "success", isLive: true, label: "Running" },
};

export function sequenceChip(status: SequenceStatus | null): SequenceChip {
  return CHIPS[status ?? "draft"];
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
}: Omit<CampaignSummary, "status">): SequenceNumber[] {
  return [
    { count: leads, label: "Leads", share: null },
    { count: contacted, label: "Contacted", share: null },
    channels.includes("linkedin")
      ? { count: accepted, label: "Accepted", share: shareOf(accepted, invited) }
      : { count: null, label: "Accepted", share: null },
    { count: replied, label: "Replied", share: shareOf(replied, contacted) },
  ];
}

export function isSequenceOutdated(error: unknown): boolean {
  return error instanceof ApiError && error.status === httpStatus.CONFLICT;
}
