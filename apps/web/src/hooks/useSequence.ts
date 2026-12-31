"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SequenceDto } from "@huglead/shared/dtos";
import { skipToken, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

interface UseSequenceOptions {
  campaignId: string | null;
  enabled: boolean;
  organizationId: string;
}

export function useSequence({ campaignId, enabled, organizationId }: UseSequenceOptions) {
  const apiClient = useApiClient();

  return useQuery<SequenceDto | null>({
    queryKey: queryKeys.organizationSequence(organizationId, campaignId ?? ""),
    queryFn:
      campaignId === null || !enabled
        ? skipToken
        : async () => {
            const body = await unwrapJson(
              () =>
                apiClient.api.organizations[":organizationId"].campaigns[
                  ":campaignId"
                ].sequence.$get({ param: { campaignId, organizationId } }),
              "Failed to load the sequence",
            );

            return body.data;
          },
    staleTime: 0,
  });
}
