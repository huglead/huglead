"use client";

import { queryKeys, time } from "@huglead/shared/constants";
import type {
  ContentAccountDisconnectedResponse,
  ContentAccountDto,
  ContentDto,
} from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import {
  CONTENT_NETWORK_NAMES,
  disconnectedLine,
  withoutContentAccount,
} from "../lib/content-accounts";
import { useApiClient } from "../providers/ApiClientProvider";
import { useRestoreContentAccount } from "./useRestoreContentAccount";

export function useDisconnectContentAccount(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { mutate: restore } = useRestoreContentAccount(organizationId);
  const queryKey = queryKeys.organizationContent(organizationId);

  return useMutation<ContentAccountDisconnectedResponse["data"], Error, ContentAccountDto>({
    mutationFn: async ({ id: accountId }) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.accounts[":accountId"].$delete({
            param: { accountId, organizationId },
          }),
        "Failed to disconnect the account",
      );

      return body.data;
    },
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ContentDto>(queryKey, (content) =>
        withoutContentAccount(content, id),
      );
    },
    onSuccess: ({ scheduledPosts }, account) => {
      toast.success(disconnectedLine(account.network, scheduledPosts), {
        action: { label: "Undo", onClick: () => restore(account) },
        duration: time.TEN_SECONDS,
      });
    },
    onError: (_err, { network }) => {
      toast.error(`${CONTENT_NETWORK_NAMES[network]} wasn't disconnected. Try again.`);
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationContentPosts(organizationId),
        }),
      ]);
    },
  });
}
