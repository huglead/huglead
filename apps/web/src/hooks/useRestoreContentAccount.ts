"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentAccountDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { CONTENT_NETWORK_NAMES } from "../lib/content-accounts";
import { useApiClient } from "../providers/ApiClientProvider";

export function useRestoreContentAccount(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation<void, Error, ContentAccountDto>({
    mutationFn: async ({ id: accountId }) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.accounts[
            ":accountId"
          ].restore.$post({ param: { accountId, organizationId } }),
        "Failed to bring the account back",
      );
    },
    onError: (_err, { network }) => {
      toast.error(`${CONTENT_NETWORK_NAMES[network]} didn't come back. Connect it again.`);
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.organizationContent(organizationId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationContentPosts(organizationId),
        }),
      ]);
    },
  });
}
