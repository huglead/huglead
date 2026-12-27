"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { MessageStyleDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

interface UseMessageStyleOptions {
  enabled?: boolean;
}

export function useMessageStyle(
  organizationId: string,
  { enabled = true }: UseMessageStyleOptions = {},
) {
  const apiClient = useApiClient();

  return useQuery<MessageStyleDto>({
    enabled,
    queryKey: queryKeys.messageStyle(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].messages.$get({
            param: { organizationId },
          }),
        "Failed to load the message settings",
      );

      return body.data;
    },
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}
