"use client";

import type { AnswerLeadBody } from "@huglead/shared/validators";
import type { ButtonStatus } from "@huglead/ui";
import { unwrapJson } from "../lib/api-response";
import {
  type AnswerChannel,
  type AnswerDraft,
  withUnconfirmedAnswer,
} from "../lib/lead-conversation";
import { sendNotice } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAnswerDraft } from "./useAnswerDraft";
import { useConversationPress } from "./useConversationPress";
import type { LeadConversationRef } from "./useLeadConversation";
import { useMarkAnswerSent } from "./useMarkAnswerSent";

export interface AnswerLead {
  draft: AnswerDraft | null;
  isSending: boolean;
  markSent: (pressId: string, onDone: () => void) => void;
  markSentStatus: ButtonStatus;
  notice: string | null;
  send: (answer: AnswerLeadBody, onDone: () => void) => void;
  write: (draft: AnswerDraft) => void;
}

export type LeadAnswers = Readonly<Record<AnswerChannel, AnswerLead>>;

function useAnswerOn(
  channel: AnswerChannel,
  { leadId, organizationId }: LeadConversationRef,
): AnswerLead {
  const apiClient = useApiClient();
  const { draft, write } = useAnswerDraft(channel, { leadId, organizationId });
  const marking = useMarkAnswerSent({ leadId, organizationId });
  const { error, isSending, reset, send } = useConversationPress<AnswerLeadBody>(
    { leadId, organizationId },
    {
      name: `answer_${channel}`,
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
    markSent: (pressId, onDone) => marking.mutate({ pressId }, { onSuccess: onDone }),
    markSentStatus: marking.isSuccess ? "idle" : marking.status,
    notice: sendNotice(error, channel),
    send,
    write: (written) => {
      reset();
      write(written);
    },
  };
}

export function useAnswerLead(ref: LeadConversationRef): LeadAnswers {
  return { direct: useAnswerOn("direct", ref), email: useAnswerOn("email", ref) };
}
