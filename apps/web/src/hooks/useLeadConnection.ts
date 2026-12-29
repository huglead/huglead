"use client";

import { queryKeys, time } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { unwrapJson } from "../lib/api-response";
import { hasMoved } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadConversationRef } from "./useLeadConversation";
import { useSaveConversation } from "./useSaveConversation";

const MIN_BETWEEN_LOOKS_MS = time.FIFTEEN_SECONDS;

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
  const shownConversation = useCallback(
    () =>
      queryClient.getQueryData<LeadConversationDto>(
        queryKeys.leadConversation(organizationId, leadId),
      ),
    [leadId, organizationId, queryClient],
  );
  const isLookDue = useCallback(() => {
    const look = queryClient.getQueryState(queryKeys.leadLinkedin(organizationId, leadId, address));
    const lookedAt = Math.max(look?.dataUpdatedAt ?? 0, look?.errorUpdatedAt ?? 0);

    return (
      shownConversation()?.connection?.relation === "asked" &&
      Date.now() - lookedAt >= MIN_BETWEEN_LOOKS_MS
    );
  }, [address, leadId, organizationId, queryClient, shownConversation]);

  const query = useQuery<LeadConversationDto["connection"]>({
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
      const before = shownConversation();
      await saveConversation(data);

      if (before !== undefined && hasMoved(before, data)) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSending(organizationId),
        });
      }

      return data.connection;
    },
    refetchOnWindowFocus: () => (isLookDue() ? "always" : false),
    retry: false,
  });
  const { refetch } = query;

  useEffect(() => {
    const lookAgain = () => {
      if (enabled && isLookDue()) {
        void refetch({ cancelRefetch: false });
      }
    };

    window.addEventListener("focus", lookAgain);
    return () => window.removeEventListener("focus", lookAgain);
  }, [enabled, isLookDue, refetch]);

  return query;
}
