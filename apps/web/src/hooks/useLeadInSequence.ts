"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadInSequenceDto } from "@huglead/shared/dtos";
import { skipToken, useQuery } from "@tanstack/react-query";
import { isMissing, unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import type { CampaignOfSequence } from "./useSequence";

const MAX_RETRIES = 3;

export interface LeadOfSequence extends CampaignOfSequence {
  leadId: string;
}

interface UseLeadInSequenceOptions extends CampaignOfSequence {
  leadId: string | null;
}

export function useLeadInSequence({
  campaignId,
  leadId,
  organizationId,
}: UseLeadInSequenceOptions) {
  const apiClient = useApiClient();
  const { leads } =
    apiClient.api.organizations[":organizationId"].campaigns[":campaignId"].sequence;

  return useQuery<LeadInSequenceDto>({
    queryFn:
      leadId === null
        ? skipToken
        : async () => {
            const body = await unwrapJson(
              () => leads[":leadId"].$get({ param: { campaignId, leadId, organizationId } }),
              "Failed to load the lead",
            );

            return body.data;
          },
    queryKey: queryKeys.organizationSequenceLead(organizationId, campaignId, leadId ?? ""),
    retry: (failureCount, error) => !isMissing(error) && failureCount < MAX_RETRIES,
    staleTime: 0,
  });
}
