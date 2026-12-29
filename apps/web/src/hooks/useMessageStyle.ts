"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys } from "@huglead/shared/constants";
import type { MessageStyleDto } from "@huglead/shared/dtos";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export interface CampaignMessages {
  campaignId: string;
  organizationId: string;
}

export function messageStyleQuery(
  apiClient: RpcClient,
  { campaignId, organizationId }: CampaignMessages,
  failedText = "Failed to load the message settings",
) {
  return queryOptions<MessageStyleDto>({
    queryKey: queryKeys.messageStyle(organizationId, campaignId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].messages.$get({
            param: { organizationId },
            query: { campaign: campaignId },
          }),
        failedText,
      );

      return body.data;
    },
  });
}

export function useMessageStyle(messages: CampaignMessages) {
  const apiClient = useApiClient();

  return useQuery({
    ...messageStyleQuery(apiClient, messages),
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}
