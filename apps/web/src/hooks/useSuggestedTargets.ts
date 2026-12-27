"use client";

import { storedTargeting, targetFields, type Targets } from "../lib/targeting-draft";
import { filledTargetsNote, type TargetingSuggestionRefusal } from "../lib/targeting-suggestion";
import { useSuggestedFields, type FieldSavers } from "./useSuggestedFields";
import { useTargetingSuggestion } from "./useTargetingSuggestion";

interface SuggestedTargets {
  ask: () => void;
  isAsking: boolean;
  isNeeded: boolean;
  // What became of the suggestion, or null while there is none.
  note: string | null;
  refusal: TargetingSuggestionRefusal | null;
  undo: (() => void) | null;
}

const NO_TARGETS: Targets = storedTargeting(null);

// Suggests who to look for from the profile. It fills only fields that are empty.
export function useSuggestedTargets(
  organizationId: string,
  savers: FieldSavers<Targets>,
): SuggestedTargets {
  const {
    data: answer,
    isError,
    isPending: isAsking,
    mutate,
  } = useTargetingSuggestion(organizationId);
  const { outcome, suggest, undo } = useSuggestedFields(targetFields, savers);

  const ask = () => {
    if (isAsking) {
      return;
    }

    mutate(undefined, {
      onSuccess: (suggestion) => {
        if (suggestion.status === "written") {
          suggest({ before: NO_TARGETS, values: suggestion.targets });
        }
      },
    });
  };

  return {
    ask,
    isAsking,
    isNeeded:
      isAsking ||
      outcome !== null ||
      targetFields.every((field) => savers[field].value.length === 0),
    note: outcome === null ? null : filledTargetsNote(outcome),
    refusal: answer?.status === "refused" ? answer.reason : isError ? "unavailable" : null,
    undo,
  };
}
