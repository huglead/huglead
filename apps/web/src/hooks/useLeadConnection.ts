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
  const msUntilNextLook = useCallback(() => {
    const look = queryClient.getQueryState(queryKeys.leadLinkedin(organizationId, leadId, address));
    const lookedAt = Math.max(look?.dataUpdatedAt ?? 0, look?.errorUpdatedAt ?? 0);

    return shownConversation()?.connection?.relation === "asked"
      ? Math.max(0, lookedAt + MIN_BETWEEN_LOOKS_MS - Date.now())
      : null;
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
    refetchOnWindowFocus: () => (msUntilNextLook() === 0 ? "always" : false),
    retry: false,
  });
  const { data, refetch } = query;
  const isAsked = data?.relation === "asked";

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const lookAgain = () => {
      const waitMs = enabled ? msUntilNextLook() : null;
      clearTimeout(timer);

      if (waitMs === 0) {
        void refetch({ cancelRefetch: false });
      } else if (waitMs !== null) {
        timer = setTimeout(() => {
          if (!document.hidden) {
            lookAgain();
          }
        }, waitMs);
      }
    };

    if (isAsked) {
      lookAgain();
    }

    window.addEventListener("focus", lookAgain);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", lookAgain);
    };
  }, [enabled, isAsked, msUntilNextLook, refetch]);

  return query;
}
