"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { mayHaveSent } from "../lib/lead-sending";
import type { LeadConversationRef } from "./useLeadConversation";

interface ConversationPress<TBody> {
  name: "answer" | "comment" | "send";
  press: (body: TBody) => Promise<LeadConversationDto>;
  withUnconfirmed: (
    conversation: LeadConversationDto | undefined,
    body: TBody,
  ) => LeadConversationDto | undefined;
}

export function useConversationPress<TBody>(
  { leadId, organizationId }: LeadConversationRef,
  { name, press, withUnconfirmed }: ConversationPress<TBody>,
) {
  const queryClient = useQueryClient();
  const conversationKey = queryKeys.leadConversation(organizationId, leadId);
  const mutationKey = [...conversationKey, name];

  const { error, mutate, reset } = useMutation<LeadConversationDto, Error, TBody>({
    mutationFn: press,
    mutationKey,
    onError: (err, body) => {
      if (mayHaveSent(err)) {
        queryClient.setQueryData<LeadConversationDto>(conversationKey, (current) =>
          withUnconfirmed(current, body),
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
    reset,
    send: (body: TBody, onSettled: () => void) => {
      if (queryClient.isMutating({ mutationKey }) === 0) {
        mutate(body, { onSettled });
      }
    },
  };
}
