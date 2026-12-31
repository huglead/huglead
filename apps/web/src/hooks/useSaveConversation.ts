"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import type { LeadConversationRef } from "./useLeadConversation";

export function useSaveConversation({ leadId, organizationId }: LeadConversationRef) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.leadConversation(organizationId, leadId);

  return async (conversation: LeadConversationDto): Promise<void> => {
    const { connection } = conversation;
    await queryClient.cancelQueries({ queryKey });
    const before = queryClient.getQueryData<LeadConversationDto>(queryKey);
    queryClient.setQueryData<LeadConversationDto>(queryKey, conversation);

    if (connection?.relation === "asked" && before?.connection?.relation !== "asked") {
      queryClient.setQueryData<LeadConversationDto["connection"]>(
        queryKeys.leadLinkedin(organizationId, leadId, connection.address),
        connection,
      );
    }
  };
}
