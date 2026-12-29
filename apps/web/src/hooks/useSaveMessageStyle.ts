"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { MessageStyleDto } from "@huglead/shared/dtos";
import type { SaveMessageStyleBody } from "@huglead/shared/validators";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { messageStyleQuery, type CampaignMessages } from "./useMessageStyle";

const FAILED_TEXT = "Couldn't save your changes. Please try again.";

type ChangesFrom = (known: MessageStyleDto) => SaveMessageStyleBody | null;

export function useSaveMessageStyle({ campaignId, organizationId }: CampaignMessages) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const query = messageStyleQuery(apiClient, { campaignId, organizationId }, FAILED_TEXT);
  const { queryKey } = query;

  return useMutation<MessageStyleDto, Error, ChangesFrom>({
    mutationFn: async (changesFrom) => {
      await queryClient.cancelQueries({ queryKey });
      const known = await queryClient.fetchQuery({
        ...query,
        networkMode: "always",
        staleTime: Infinity,
      });
      const changes = changesFrom(known);

      if (changes === null) {
        return known;
      }

      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].messages.$put({
            json: changes,
            param: { organizationId },
            query: { campaign: campaignId },
          }),
        FAILED_TEXT,
      );

      return body.data;
    },
    onError: async () => {
      await queryClient.cancelQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey, refetchType: "none" });
    },
    onSuccess: async (saved) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MessageStyleDto>(queryKey, saved);
      queryClient.removeQueries({ queryKey: queryKeys.leadDetails(organizationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) });
    },
    scope: { id: `message-style:${campaignId}` },
  });
}
