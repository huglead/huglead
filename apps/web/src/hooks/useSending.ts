"use client";

import type { RpcClient } from "@huglead/rpc";
import { queryKeys } from "@huglead/shared/constants";
import type { SendingDto } from "@huglead/shared/dtos";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { sendingPollMs } from "../lib/sending";
import { useApiClient } from "../providers/ApiClientProvider";

interface UseSendingOptions {
  enabled: boolean;
  isWatched?: boolean;
}

export function sendingQuery(apiClient: RpcClient, organizationId: string) {
  return queryOptions<SendingDto>({
    queryKey: queryKeys.organizationSending(organizationId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].sending.$get({
            param: { organizationId },
          }),
        "Failed to load the page",
      );

      return body.data;
    },
  });
}

export function useSending(
  organizationId: string,
  { enabled, isWatched = false }: UseSendingOptions,
) {
  const apiClient = useApiClient();

  return useQuery({
    ...sendingQuery(apiClient, organizationId),
    enabled,
    refetchInterval: isWatched ? ({ state }) => sendingPollMs(state.data) : false,
  });
}
