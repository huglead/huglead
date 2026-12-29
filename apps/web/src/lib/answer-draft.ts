import * as z from "zod";
import type { AnswerDraft } from "./lead-conversation";
import {
  safeSessionGetItem,
  safeSessionKeys,
  safeSessionRemoveItem,
  safeSessionSetItem,
} from "./storage";
import { isAnswerDraftKey, type StorageKey } from "./storage-keys";

const AnswerDraftSchema = z.object({
  sentBefore: z.int().nonnegative(),
  text: z.string(),
});

export function readAnswerDraft(key: StorageKey): AnswerDraft | null {
  const raw = safeSessionGetItem(key);

  if (raw === null) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  return AnswerDraftSchema.safeParse(parsed).data ?? null;
}

export function saveAnswerDraft(key: StorageKey, draft: AnswerDraft): void {
  if (draft.text.trim() === "") {
    safeSessionRemoveItem(key);
  } else {
    safeSessionSetItem(key, JSON.stringify(draft));
  }
}

export function clearAnswerDrafts(): void {
  safeSessionKeys().filter(isAnswerDraftKey).forEach(safeSessionRemoveItem);
}
