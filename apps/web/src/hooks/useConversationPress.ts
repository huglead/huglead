"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadConversationDto } from "@huglead/shared/dtos";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import type { AnswerChannel } from "../lib/lead-conversation";
import { mayHaveSent } from "../lib/lead-sending";
import type { LeadConversationRef } from "./useLeadConversation";
import { useSaveConversation } from "./useSaveConversation";

interface ConversationPress<TBody> {
  name: `answer_${AnswerChannel}` | "comment" | "message" | "request" | "send";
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
  const saveConversation = useSaveConversation({ leadId, organizationId });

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
    onSuccess: saveConversation,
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
