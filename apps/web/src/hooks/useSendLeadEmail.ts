"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import type { SendLeadEmailBody } from "@huglead/shared/validators";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { mayHaveSent, withUnconfirmedEmail } from "../lib/lead-email";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadConversationRef } from "./useLeadConversation";

export function useSendLeadEmail({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const conversationKey = queryKeys.leadConversation(organizationId, leadId);
  const mutationKey = [...conversationKey, "send"];

  const { error, mutate } = useMutation<LeadConversationDto, Error, SendLeadEmailBody>({
    mutationFn: async (seen) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].messages.email.send.$post(
            { json: seen, param: { leadId, organizationId } },
          ),
        "Failed to send the email",
      );

      return body.data;
    },
    mutationKey,
    onError: (err, seen) => {
      if (mayHaveSent(err)) {
        queryClient.setQueryData<LeadConversationDto>(conversationKey, (current) =>
          withUnconfirmedEmail(current, seen),
        );
      }

      void queryClient.invalidateQueries({ queryKey: conversationKey });
    },
    onSettled: async () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.lead(organizationId, leadId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.organizationSending(organizationId) }),
      ]);
    },
    onSuccess: async (conversation) => {
      await queryClient.cancelQueries({ queryKey: conversationKey });
      queryClient.setQueryData<LeadConversationDto>(conversationKey, conversation);
    },
  });

  return {
    error,
    isSending: useIsMutating({ mutationKey }) > 0,
    send: (seen: SendLeadEmailBody, onSettled: () => void) => {
      if (queryClient.isMutating({ mutationKey }) === 0) {
        mutate(seen, { onSettled });
      }
    },
  };
}
