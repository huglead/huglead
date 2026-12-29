"use client";

import { useEffect, useState } from "react";
import { readAnswerDraft, saveAnswerDraft } from "../lib/answer-draft";
import { type AnswerChannel, type AnswerDraft, draftOf } from "../lib/lead-conversation";
import { safeSessionRemoveItem } from "../lib/storage";
import { answerDraftKey, type StorageKey } from "../lib/storage-keys";
import { type LeadConversationRef, useLeadConversation } from "./useLeadConversation";
import { useSessionUser } from "./useSessionUser";

interface WrittenDraft {
  draft: AnswerDraft;
  key: StorageKey | null;
}

interface UseAnswerDraft {
  draft: AnswerDraft | null;
  write: (draft: AnswerDraft) => void;
}

export function useAnswerDraft(
  channel: AnswerChannel,
  { leadId, organizationId }: LeadConversationRef,
): UseAnswerDraft {
  const userId = useSessionUser()?.id ?? null;
  const key = userId === null ? null : answerDraftKey({ channel, leadId, organizationId, userId });
  const [written, setWritten] = useState<WrittenDraft | null>(null);
  const { data: conversation } = useLeadConversation({ enabled: false, leadId, organizationId });
  const kept = key === null ? null : readAnswerDraft(key);
  const draft = written?.key === key ? written.draft : kept;
  const isSent =
    draft !== null && draftOf(draft.text, conversation, channel).sentBefore > draft.sentBefore;

  useEffect(() => {
    if (isSent && key !== null) {
      safeSessionRemoveItem(key);
    }
  }, [isSent, key]);

  return {
    draft,
    write: (next) => {
      setWritten({ draft: next, key });

      if (key !== null) {
        saveAnswerDraft(key, next);
      }
    },
  };
}
