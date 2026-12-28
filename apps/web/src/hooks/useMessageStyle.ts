"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys } from "@huglead/shared/constants";
import type { MessageStyleDto } from "@huglead/shared/dtos";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

interface UseMessageStyleOptions {
  enabled?: boolean;
}

export function messageStyleQuery(
  apiClient: RpcClient,
  organizationId: string,
  failedText = "Failed to load the message settings",
) {
  return queryOptions<MessageStyleDto>({
    queryKey: queryKeys.messageStyle(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].messages.$get({
            param: { organizationId },
          }),
        failedText,
      );

      return body.data;
    },
  });
}

export function useMessageStyle(
  organizationId: string,
  { enabled = true }: UseMessageStyleOptions = {},
) {
  const apiClient = useApiClient();

  return useQuery({
    ...messageStyleQuery(apiClient, organizationId),
    enabled,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}
