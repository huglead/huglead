"use client";

import type { LeadConversationDto } from "@huglead/shared/dtos";
import type { MarkAnswerSentBody } from "@huglead/shared/validators";
import { useMutation } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadConversationRef } from "./useLeadConversation";
import { useSaveConversation } from "./useSaveConversation";

export function useMarkAnswerSent({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();
  const saveConversation = useSaveConversation({ leadId, organizationId });

  return useMutation<LeadConversationDto, Error, MarkAnswerSentBody>({
    mutationFn: async (answer) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].conversation.answers[
            "mark-sent"
          ].$post({ json: answer, param: { leadId, organizationId } }),
        "Failed to mark the reply as sent",
      );

      return body.data;
    },
    onSuccess: saveConversation,
  });
}
