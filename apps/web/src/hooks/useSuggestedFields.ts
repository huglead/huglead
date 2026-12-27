"use client";

import { useState } from "react";
import { isSame } from "../lib/autosave";
import type { SuggestionOutcome } from "../lib/suggestion-note";
import type { Autosave } from "./useAutosave";

type SuggestedValue = string | readonly unknown[];

export type FieldSavers<Values> = { readonly [Field in keyof Values]: Autosave<Values[Field]> };

interface Suggestion<Values> {
  // What each field had when the suggestion was asked for.
  before: Values;
  // The fields whose values were held then.
  held?: readonly (keyof Values)[];
  // What was stored then, where a field may have had something else.
  stored?: Values;
  // An empty one says nothing about its field.
  values: Values;
}

interface SuggestedFields<Values> {
  // What became of the suggestion, or null while there is none.
  outcome: SuggestionOutcome | null;
  suggest: (suggestion: Suggestion<Values>) => void;
  undo: (() => void) | null;
}

// Fills in several fields that save themselves with what nobody chose. What the user or somebody
// else changed since it was asked for stays. It can be taken back until somebody changes one of
// the fields or the user leaves the page.
export function useSuggestedFields<Values extends Record<keyof Values, SuggestedValue>>(
  fields: readonly (keyof Values)[],
  savers: FieldSavers<Values>,
): SuggestedFields<Values> {
  const [suggestion, setSuggestion] = useState<Suggestion<Values> | null>(null);

  // Undo would take back what anybody changed since, so it goes with the first change.
  if (suggestion !== null && fields.some((field) => savers[field].suggestion === "none")) {
    setSuggestion(null);
  }

  const suggest = (next: Suggestion<Values>) => {
    const { before, held = [], stored = before, values } = next;

    fields.forEach((field) => {
      const value = values[field].length === 0 ? before[field] : values[field];
      savers[field].suggest(value, before[field], held.includes(field), stored[field]);
    });
    setSuggestion(next);
  };

  if (suggestion === null) {
    return { outcome: null, suggest, undo: null };
  }

  const { before, values } = suggestion;
  const suggested = fields.filter((field) => values[field].length > 0);
  const filled = suggested.filter((field) => savers[field].suggestion !== "declined");
  const kept = suggested.filter(
    (field) => !filled.includes(field) && !isSame(savers[field].value, values[field]),
  );
  const isSaved = suggested
    .filter((field) => !kept.includes(field))
    .every((field) => {
      const { error, isHeld, status } = savers[field];
      return error === null && !isHeld && status !== "saving";
    });

  const undo = () => {
    setSuggestion(null);
    filled.forEach((field) => savers[field].fill(before[field]));
  };

  return {
    outcome: { filled: filled.length, isSaved, kept: kept.length },
    suggest,
    undo: filled.length === 0 ? null : undo,
  };
}
