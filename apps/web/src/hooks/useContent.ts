"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export function useContent(organizationId: string, { enabled }: { enabled: boolean }) {
  const apiClient = useApiClient();

  return useQuery<ContentDto>({
    queryKey: queryKeys.organizationContent(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.$get({
            param: { organizationId },
          }),
        "Failed to load the page",
      );

      return body.data;
    },
    enabled,
  });
}
