"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys, time } from "@huglead/shared/constants";
import type { SequenceDto } from "@huglead/shared/dtos";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export interface CampaignOfSequence {
  campaignId: string;
  organizationId: string;
}

const PEOPLE_POLL_MS = 15 * time.ONE_SECOND;

interface UseSequenceOptions extends CampaignOfSequence {
  enabled: boolean;
}

async function loadSequence(
  apiClient: RpcClient,
  param: CampaignOfSequence,
): Promise<SequenceDto | null> {
  const body = await unwrapJson(
    () =>
      apiClient.api.organizations[":organizationId"].campaigns[":campaignId"].sequence.$get({
        param,
      }),
    "Failed to load the sequence",
  );

  return body.data;
}

export function sequenceQuery(apiClient: RpcClient, campaign: CampaignOfSequence) {
  return queryOptions<SequenceDto | null>({
    queryFn: () => loadSequence(apiClient, campaign),
    queryKey: queryKeys.organizationSequence(campaign.organizationId, campaign.campaignId),
    staleTime: 0,
  });
}

export function useSequence({ enabled, ...campaign }: UseSequenceOptions) {
  const apiClient = useApiClient();
  const query = sequenceQuery(apiClient, campaign);

  return useQuery({
    ...query,
    queryFn: enabled ? query.queryFn : skipToken,
    refetchInterval: ({ state: { data } }) =>
      data == null || data.status === "draft" ? false : PEOPLE_POLL_MS,
    refetchOnWindowFocus: "always",
  });
}
