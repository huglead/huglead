"use client";

import { useState } from "react";
import { isSame } from "../lib/autosave";
import type { SuggestionOutcome } from "../lib/suggestion-note";
import type { Autosave } from "./useAutosave";

type SuggestedValue = string | readonly unknown[];

export type FieldSavers<Values> = { readonly [Field in keyof Values]: Autosave<Values[Field]> };

interface Suggestion<Values> {
  before: Values;
  held?: readonly (keyof Values)[];
  stored?: Values;
  values: Values;
}

interface SuggestedFields<Values> {
  outcome: SuggestionOutcome | null;
  suggest: (suggestion: Suggestion<Values>) => void;
  undo: (() => void) | null;
}

export function useSuggestedFields<Values extends Record<keyof Values, SuggestedValue>>(
  fields: readonly (keyof Values)[],
  savers: FieldSavers<Values>,
): SuggestedFields<Values> {
  const [suggestion, setSuggestion] = useState<Suggestion<Values> | null>(null);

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
