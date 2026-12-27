"use client";

import {
  draftedFields,
  type DraftedFields,
  type ProfileDraftRefusal,
  type WrittenDraft,
} from "../lib/profile-draft";
import type { SuggestionOutcome } from "../lib/suggestion-note";
import { finishSaves } from "../lib/unsaved-changes";
import { useProfileDraft } from "./useProfileDraft";
import { useSuggestedFields, type FieldSavers } from "./useSuggestedFields";

interface WrittenProfileOptions {
  // Without a description it waits for a button, also when somebody else gives it one meanwhile.
  isDescribed: boolean;
  organizationId: string;
  savers: FieldSavers<DraftedFields>;
}

interface WrittenProfile {
  isWriting: boolean;
  refusal: ProfileDraftRefusal | null;
  undo: (() => void) | null;
  write: () => void;
  // What was written and what became of it, or null while there is none.
  written: { draft: WrittenDraft; outcome: SuggestionOutcome } | null;
}

// Writes the profile from the website. It takes the place of what is there when the user asks.
export function useWrittenProfile({
  isDescribed,
  organizationId,
  savers,
}: Readonly<WrittenProfileOptions>): WrittenProfile {
  const { data: answer, isError, isPending: isWriting, mutate } = useProfileDraft(organizationId);
  const { outcome, suggest, undo } = useSuggestedFields(draftedFields, savers);
  const { description, industry, keyFeatures, socialProof } = savers;

  const write = () => {
    if (isWriting) {
      return;
    }

    const before: DraftedFields = {
      description: description.savable,
      industry: industry.savable,
      keyFeatures: keyFeatures.savable,
      socialProof: socialProof.savable,
    };
    const stored: DraftedFields = {
      description: description.saved,
      industry: industry.saved,
      keyFeatures: keyFeatures.saved,
      socialProof: socialProof.saved,
    };

    // A change that couldn't be saved is not written over, so it gets one more try.
    void finishSaves();
    mutate(
      { description: description.value.trim() === "" ? null : description.value },
      {
        onSuccess: (written) => {
          if (written.status === "written") {
            const held = isDescribed ? [] : (["description"] as const);
            suggest({ before, held, stored, values: written.draft });
          }
        },
      },
    );
  };

  return {
    isWriting,
    refusal: answer?.status === "refused" ? answer.reason : isError ? "unavailable" : null,
    undo,
    write,
    written:
      outcome === null || answer?.status !== "written" ? null : { draft: answer.draft, outcome },
  };
}
