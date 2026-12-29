"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import type { SendingChannel } from "../lib/sending-lines";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadConversationRef } from "./useLeadConversation";

export function useCheckLeadMessage({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const conversationKey = queryKeys.leadConversation(organizationId, leadId);

  return useMutation<LeadConversationDto, Error, SendingChannel>({
    mutationFn: async (channel) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].messages[
            ":channel"
          ].check.$post({ param: { channel, leadId, organizationId } }),
        "Failed to check the message",
      );

      return body.data;
    },
    onSuccess: async (conversation) => {
      await queryClient.cancelQueries({ queryKey: conversationKey });
      queryClient.setQueryData<LeadConversationDto>(conversationKey, conversation);
      void queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.lead(organizationId, leadId) });
    },
  });
}
