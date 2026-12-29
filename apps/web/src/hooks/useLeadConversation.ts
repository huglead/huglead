"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { conversationPollMs, hasMoved } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";

export interface LeadConversationRef {
  leadId: string;
  organizationId: string;
}

interface UseLeadConversationOptions extends LeadConversationRef {
  enabled: boolean;
}

export function useLeadConversation({
  enabled,
  leadId,
  organizationId,
}: UseLeadConversationOptions) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.leadConversation(organizationId, leadId);

  return useQuery<LeadConversationDto>({
    enabled,
    queryKey,
    queryFn: async () => {
      const { data } = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].conversation.$get({
            param: { leadId, organizationId },
          }),
        "Failed to load the conversation",
      );
      const before = queryClient.getQueryData<LeadConversationDto>(queryKey);

      if (before !== undefined && hasMoved(before, data)) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.lead(organizationId, leadId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSending(organizationId),
        });
      }

      return data;
    },
    refetchInterval: ({ state }) => conversationPollMs(state.data),
    refetchOnWindowFocus: "always",
    retry: 1,
    staleTime: 0,
  });
}
