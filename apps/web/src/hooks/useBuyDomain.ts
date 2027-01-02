"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { DomainDto, DomainsDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { DOMAINS_FAILED } from "../lib/domains";
import { useApiClient } from "../providers/ApiClientProvider";

export function useBuyDomain(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.organizationDomains(organizationId);

  return useMutation({
    mutationFn: async (name: string): Promise<DomainDto> => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].domains.$post({
            json: { name },
            param: { organizationId },
          }),
        DOMAINS_FAILED,
      );

      return body.data;
    },
    onSuccess: (domain) => {
      queryClient.setQueryData<DomainsDto>(queryKey, (domains) =>
        domains?.status === "on" ? { ...domains, domains: [domain] } : domains,
      );
    },
    onSettled: async () => queryClient.invalidateQueries({ queryKey }),
  });
}
