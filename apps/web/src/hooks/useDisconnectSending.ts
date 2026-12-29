"use client";

import { queryKeys } from "@huglead/shared/constants";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { SENDING_FAILED } from "../lib/sending";
import { useApiClient } from "../providers/ApiClientProvider";

export function useDisconnectSending(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: async (connectionId) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].sending.connections[
            ":connectionId"
          ].$delete({ param: { connectionId, organizationId } }),
        SENDING_FAILED,
      );
    },
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.organizationSending(organizationId) }),
  });
}
