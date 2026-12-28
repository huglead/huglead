"use client";

import { storedTargeting, targetFields, type Targets } from "../lib/targeting-draft";
import { filledTargetsNote, type TargetingSuggestionRefusal } from "../lib/targeting-suggestion";
import { useSuggestedFields, type FieldSavers } from "./useSuggestedFields";
import { useTargetingSuggestion } from "./useTargetingSuggestion";

interface SuggestedTargetsOptions {
  campaignId: string;
  organizationId: string;
  savers: FieldSavers<Targets>;
}

interface SuggestedTargets {
  ask: () => void;
  isAsking: boolean;
  isNeeded: boolean;
  note: string | null;
  refusal: TargetingSuggestionRefusal | null;
  undo: (() => void) | null;
}

const NO_TARGETS: Targets = storedTargeting(null);

export function useSuggestedTargets({
  campaignId,
  organizationId,
  savers,
}: Readonly<SuggestedTargetsOptions>): SuggestedTargets {
  const {
    data: answer,
    isError,
    isPending: isAsking,
    mutate,
  } = useTargetingSuggestion({ campaignId, organizationId });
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
