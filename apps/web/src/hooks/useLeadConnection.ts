"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { hasMoved } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadConversationRef } from "./useLeadConversation";
import { useSaveConversation } from "./useSaveConversation";

interface UseLeadConnectionOptions {
  address: string | null;
  enabled: boolean;
}

export function useLeadConnection(
  { leadId, organizationId }: LeadConversationRef,
  { address, enabled }: UseLeadConnectionOptions,
) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const saveConversation = useSaveConversation({ leadId, organizationId });

  return useQuery<LeadConversationDto["connection"]>({
    enabled,
    queryKey: queryKeys.leadLinkedin(organizationId, leadId, address),
    queryFn: async () => {
      const { data } = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].linkedin.$get({
            param: { leadId, organizationId },
          }),
        "Failed to look the lead up on LinkedIn",
      );
      const before = queryClient.getQueryData<LeadConversationDto>(
        queryKeys.leadConversation(organizationId, leadId),
      );
      await saveConversation(data);

      if (before !== undefined && hasMoved(before, data)) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSending(organizationId),
        });
      }

      return data.connection;
    },
    retry: false,
  });
}
