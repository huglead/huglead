"use client";

import { queryKeys, time } from "@huglead/shared/constants";
import type { LeadPreviewDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

const SEARCH_POLL_MS = 2.5 * time.ONE_SECOND;
const ANSWER_WITHIN_MS = 15 * time.ONE_SECOND;

export function useLeadPreview(organizationId: string) {
  const apiClient = useApiClient();

  return useQuery<LeadPreviewDto | null>({
    queryKey: queryKeys.leadPreview(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].preview.$get(
            { param: { organizationId } },
            { init: { signal: AbortSignal.timeout(ANSWER_WITHIN_MS) } },
          ),
        "Failed to load the first leads",
      );

      return body.data;
    },
    refetchInterval: ({ state: { data } }) =>
      data?.status === "searching" || data?.photosPending === true ? SEARCH_POLL_MS : false,
  });
}
