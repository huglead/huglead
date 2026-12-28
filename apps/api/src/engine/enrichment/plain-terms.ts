import { textTerms } from "../fingerprint.js";
import { searchable } from "../lead-keys.js";

export function plainTerms(text: string): string[] {
  return textTerms(searchable(text));
}

export function squashed(text: string): string {
  return plainTerms(text).join("");
}
