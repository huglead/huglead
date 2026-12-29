"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ConnectedAppDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

export function useDisconnectApp() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      await unwrapJson(
        () => apiClient.api.account["connected-apps"][":id"].$delete({ param: { id } }),
        "Failed to disconnect the app",
      );
    },
    onSuccess: (_data, id) => {
      const queryKey = queryKeys.connectedApps();

      queryClient.setQueryData<ConnectedAppDto[]>(queryKey, (apps) =>
        apps?.filter((app) => app.id !== id),
      );
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}
