"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { DomainsDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { domainsPollMs } from "../lib/domains";
import { useApiClient } from "../providers/ApiClientProvider";

interface UseDomainsOptions {
  enabled: boolean;
  isWatched?: boolean;
}

export function useDomains(
  organizationId: string,
  { enabled, isWatched = false }: UseDomainsOptions,
) {
  const apiClient = useApiClient();

  return useQuery<DomainsDto>({
    queryKey: queryKeys.organizationDomains(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].domains.$get({
            param: { organizationId },
          }),
        "Failed to load the domains",
      );

      return body.data;
    },
    enabled,
    refetchInterval: isWatched ? ({ state }) => domainsPollMs(state.data) : false,
  });
}
