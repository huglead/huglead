"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SequencesDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export function useSequences(organizationId: string, { enabled }: { enabled: boolean }) {
  const apiClient = useApiClient();

  return useQuery<SequencesDto>({
    queryKey: queryKeys.organizationSequences(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].sequences.$get({
            param: { organizationId },
          }),
        "Failed to load the sequences",
      );

      return body.data;
    },
    enabled,
    retry: false,
  });
}
