"use client";

import { queryKeys, time } from "@huglead/shared/constants";
import type { ContentAccountDto, ContentDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { CONTENT_NETWORK_NAMES, withoutContentAccount } from "../lib/content-accounts";
import { useApiClient } from "../providers/ApiClientProvider";
import { useRestoreContentAccount } from "./useRestoreContentAccount";

export function useDisconnectContentAccount(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { mutate: restore } = useRestoreContentAccount(organizationId);
  const queryKey = queryKeys.organizationContent(organizationId);

  return useMutation<void, Error, ContentAccountDto>({
    mutationFn: async ({ id: accountId }) => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.accounts[":accountId"].$delete({
            param: { accountId, organizationId },
          }),
        "Failed to disconnect the account",
      );
    },
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ContentDto>(queryKey, (content) =>
        withoutContentAccount(content, id),
      );
    },
    onSuccess: (_data, account) => {
      toast.success(`${CONTENT_NETWORK_NAMES[account.network]} disconnected`, {
        action: { label: "Undo", onClick: () => restore(account) },
        duration: time.TEN_SECONDS,
      });
    },
    onError: (_err, { network }) => {
      toast.error(`${CONTENT_NETWORK_NAMES[network]} wasn't disconnected. Try again.`);
    },
    onSettled: async () => queryClient.invalidateQueries({ queryKey }),
  });
}
