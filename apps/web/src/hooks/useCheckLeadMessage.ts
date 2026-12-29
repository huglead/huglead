"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto, MessageChannel } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadConversationRef } from "./useLeadConversation";
import { useSaveConversation } from "./useSaveConversation";

export function useCheckLeadMessage({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const saveConversation = useSaveConversation({ leadId, organizationId });

  return useMutation<LeadConversationDto, Error, MessageChannel>({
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
      await saveConversation(conversation);
      void queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.lead(organizationId, leadId) });
    },
  });
}
