export interface SuggestionOutcome {
  filled: number;
  isSaved: boolean;
  kept: number;
}

const KEPT_NOTE = "Fields changed meanwhile stay as they are.";

export function suggestionNote({ filled, kept }: SuggestionOutcome, note: string): string {
  if (kept === 0) {
    return note;
  }

  return `${filled === 0 ? "Nothing was filled in." : note} ${KEPT_NOTE}`;
}
