"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import type { LeadConversationRef } from "./useLeadConversation";

export function useSaveConversation({ leadId, organizationId }: LeadConversationRef) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.leadConversation(organizationId, leadId);

  return async (conversation: LeadConversationDto): Promise<void> => {
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<LeadConversationDto>(queryKey, conversation);
  };
}
