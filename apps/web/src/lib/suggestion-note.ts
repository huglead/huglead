export interface SuggestionOutcome {
  // How many fields took what was suggested for them.
  filled: number;
  // Whether everything that the fields show of it is stored.
  isSaved: boolean;
  // How many fields show something else, because it was changed since the suggestion was asked for.
  kept: number;
}

const KEPT_NOTE = "Fields changed meanwhile stay as they are.";

// `note` says what the suggestion is, for as long as something of it is there.
export function suggestionNote({ filled, kept }: SuggestionOutcome, note: string): string {
  if (kept === 0) {
    return note;
  }

  return `${filled === 0 ? "Nothing was filled in." : note} ${KEPT_NOTE}`;
}
