"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys } from "@huglead/shared/constants";
import type { DomainSearchDto } from "@huglead/shared/dtos";
import type { DomainSearchQuery } from "@huglead/shared/validators";
import { useMutation, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { DOMAINS_FAILED } from "../lib/domains";
import { useApiClient } from "../providers/ApiClientProvider";

async function searchDomains(
  apiClient: RpcClient,
  organizationId: string,
  query: DomainSearchQuery,
): Promise<DomainSearchDto> {
  const body = await unwrapJson(
    () =>
      apiClient.api.organizations[":organizationId"].domains.search.$get({
        param: { organizationId },
        query,
      }),
    DOMAINS_FAILED,
  );

  return body.data;
}

export function useDomainSuggestions(organizationId: string) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: queryKeys.organizationDomainSuggestions(organizationId),
    queryFn: async () => searchDomains(apiClient, organizationId, {}),
    retry: false,
  });
}

export function useDomainSearch(organizationId: string) {
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: async (name: string) => searchDomains(apiClient, organizationId, { name }),
  });
}
