"use client";

import { launchStage, queryKeys } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAfterPageData } from "./useAfterPageData";

export function useLeadUsage(organizationId: string) {
  const apiClient = useApiClient();
  const isAfterPageData = useAfterPageData();

  return useQuery<LeadUsageDto>({
    enabled: launchStage === "beta" && isAfterPageData,
    queryKey: queryKeys.leadUsage(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"]["lead-usage"].$get({
            param: { organizationId },
          }),
        "Failed to load the lead usage",
      );

      return body.data;
    },
    refetchOnWindowFocus: "always",
  });
}

export function useReachedLeadLimit(organizationId: string): number | null {
  const { data: usage } = useLeadUsage(organizationId);
  const limit = usage?.limit ?? null;

  return usage !== undefined && limit !== null && usage.found >= limit ? limit : null;
}
