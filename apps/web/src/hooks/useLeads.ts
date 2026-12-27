"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadListDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import {
  isFindingLeads,
  leadListQuery,
  WORKING_REFRESH_MS,
  type LeadsView,
} from "../lib/leads-view";
import { useApiClient } from "../providers/ApiClientProvider";

export function useLeads(organizationId: string, view: LeadsView, enabled = true) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const query = leadListQuery(view);

  return useQuery<LeadListDto>({
    enabled,
    queryKey: queryKeys.leadList(organizationId, query),
    queryFn: async () => {
      void queryClient.invalidateQueries(
        { queryKey: queryKeys.leadUsage(organizationId) },
        { cancelRefetch: false },
      );
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads.$get({
            param: { organizationId },
            query,
          }),
        "Failed to load leads",
      );

      return body.data;
    },
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === organizationId ? previous : undefined,
    refetchInterval: ({ state: { data } }) =>
      data !== undefined && isFindingLeads(data) ? WORKING_REFRESH_MS : false,
  });
}
