"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys, time } from "@huglead/shared/constants";
import type { CampaignListDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

interface UseOrganizationCampaignsOptions {
  enabled: boolean;
}

export async function fetchOrganizationCampaigns(
  apiClient: RpcClient,
  organizationId: string,
  failedText = "Failed to load the campaigns",
): Promise<CampaignListDto> {
  const body = await unwrapJson(
    () =>
      apiClient.api.organizations[":organizationId"].campaigns.$get({ param: { organizationId } }),
    failedText,
  );

  return body.data;
}

export function useOrganizationCampaigns(
  organizationId: string,
  { enabled }: UseOrganizationCampaignsOptions,
) {
  const apiClient = useApiClient();

  return useQuery<CampaignListDto>({
    enabled,
    queryFn: () => fetchOrganizationCampaigns(apiClient, organizationId),
    queryKey: queryKeys.organizationCampaigns(organizationId),
    refetchInterval: ({ state: { data } }) => (data === undefined ? false : time.FIVE_SECONDS),
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}
