"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isMissing, unwrapJson } from "../lib/api-response";
import { leadRefreshMs } from "../lib/lead-draft";
import { useApiClient } from "../providers/ApiClientProvider";

const MAX_RETRIES = 3;

export function useLead(organizationId: string, leadId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.lead(organizationId, leadId);

  return useQuery<LeadDetailsDto>({
    queryKey,
    queryFn: async () => {
      const before = queryClient.getQueryState<LeadDetailsDto>(queryKey)?.dataUpdateCount;
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].$get({
            param: { leadId, organizationId },
          }),
        "Failed to load lead",
      );
      const stored = queryClient.getQueryState<LeadDetailsDto>(queryKey);

      // A change made while this was loading is newer than its answer.
      return stored?.data !== undefined && stored.dataUpdateCount !== before
        ? stored.data
        : body.data;
    },
    refetchInterval: ({ state: { data, error } }) =>
      data !== undefined && !isMissing(error) ? leadRefreshMs(data) : false,
    retry: (failureCount, error) => !isMissing(error) && failureCount < MAX_RETRIES,
    staleTime: 0,
  });
}
