"use client";

import type { AnswerLeadBody } from "@huglead/shared/validators";
import { useState } from "react";
import { unwrapJson } from "../lib/api-response";
import { type AnswerDraft, withUnconfirmedAnswer } from "../lib/lead-conversation";
import { sendNotice } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useConversationPress } from "./useConversationPress";
import type { LeadConversationRef } from "./useLeadConversation";

export interface AnswerLead {
  draft: AnswerDraft | null;
  isSending: boolean;
  notice: string | null;
  send: (answer: AnswerLeadBody, onDone: () => void) => void;
  write: (draft: AnswerDraft) => void;
}

export function useAnswerLead({ leadId, organizationId }: LeadConversationRef): AnswerLead {
  const apiClient = useApiClient();
  const [draft, setDraft] = useState<AnswerDraft | null>(null);
  const { error, isSending, reset, send } = useConversationPress<AnswerLeadBody>(
    { leadId, organizationId },
    {
      name: "answer",
      press: async (answer) => {
        const body = await unwrapJson(
          () =>
            apiClient.api.organizations[":organizationId"].leads[
              ":leadId"
            ].conversation.answers.$post({ json: answer, param: { leadId, organizationId } }),
          "Failed to send the reply",
        );

        return body.data;
      },
      withUnconfirmed: withUnconfirmedAnswer,
    },
  );

  return {
    draft,
    isSending,
    notice: sendNotice(error, "email"),
    send,
    write: (written) => {
      reset();
      setDraft(written);
    },
  };
}
