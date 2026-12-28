"use client";

import { useSearchParams } from "next/navigation";
import { requestedCampaignId } from "../lib/campaigns";

export function useRequestedCampaignId(): string | null {
  return requestedCampaignId(useSearchParams());
}
