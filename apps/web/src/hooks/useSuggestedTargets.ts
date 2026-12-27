"use client";

import { useState } from "react";
import { storedTargeting, targetFields, type Targets } from "../lib/targeting-draft";
import { filledTargetsNote, type TargetingSuggestionRefusal } from "../lib/targeting-suggestion";
import type { Autosave } from "./useAutosave";
import { useTargetingSuggestion } from "./useTargetingSuggestion";

type TargetSavers = { readonly [Field in keyof Targets]: Autosave<Targets[Field]> };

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

// Suggests who to look for from the profile. It fills only fields that are empty, and is saved like
// any other change. It can be taken back until somebody changes a target or the user leaves the
// page.
export function useSuggestedTargets(
  organizationId: string,
  savers: TargetSavers,
): SuggestedTargets {
  const [suggested, setSuggested] = useState<Targets | null>(null);
  const {
    data: answer,
    isError,
    isPending: isAsking,
    mutate,
  } = useTargetingSuggestion(organizationId);
  const wanted = targetFields.filter((field) => (suggested?.[field].length ?? 0) > 0);
  const filled = wanted.filter((field) => savers[field].suggestion !== "declined");
  const isSaved = filled.every((field) => {
    const { error, status, suggestion } = savers[field];
    return suggestion === "taken" && error === null && status !== "saving";
  });

  // Undo would take back what anybody changed since, so it goes with the first change.
  if (suggested !== null && targetFields.some((field) => savers[field].suggestion === "none")) {
    setSuggested(null);
  }

  const suggest = <Field extends keyof Targets>(field: Field, targets: Targets) => {
    savers[field].suggest(targets[field], NO_TARGETS[field]);
  };

  const empty = <Field extends keyof Targets>(field: Field) => {
    savers[field].fill(NO_TARGETS[field]);
  };

  const ask = () => {
    if (isAsking) {
      return;
    }

    mutate(undefined, {
      onSuccess: (suggestion) => {
        if (suggestion.status === "written") {
          targetFields.forEach((field) => suggest(field, suggestion.targets));
          setSuggested(suggestion.targets);
        }
      },
    });
  };

  const undo = () => {
    setSuggested(null);
    filled.forEach(empty);
  };

  return {
    ask,
    isAsking,
    isNeeded:
      isAsking ||
      suggested !== null ||
      targetFields.every((field) => savers[field].value.length === 0),
    note:
      suggested === null
        ? null
        : filledTargetsNote({
            filled: filled.length,
            isSaved,
            suggested: wanted.length,
          }),
    refusal: answer?.status === "refused" ? answer.reason : isError ? "unavailable" : null,
    undo: filled.length === 0 ? null : undo,
  };
}
