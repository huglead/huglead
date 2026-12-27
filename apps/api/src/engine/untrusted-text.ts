import { cleanUntrustedText } from "@huglead/shared/utils";

export { cleanUntrustedText };
export const FIELD_MAX_LENGTH = 300;
const DESCRIPTION_MAX_LENGTH = 1000;

const ELLIPSIS = "\u2026";
const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });
const LINKS = /(?:[a-z][a-z\d+.-]{0,30}:\/\/|www\.)\S*/gi;
const WHITESPACE = /\s+/g;

export function cleanUntrustedField(value: string | null | undefined): string | null {
  return cleanUntrustedText(value ?? "", FIELD_MAX_LENGTH) || null;
}

export function withoutLinks(text: string): string {
  return text.replace(LINKS, "").replace(WHITESPACE, " ").trim();
}

export function cutAtWord(text: string, maxLength: number): string {
  const cut = cleanUntrustedText(text, maxLength);
  const isWordCut = cut.length < text.length && !/\s/.test(text.charAt(cut.length));
  const lastSpace = isWordCut ? cut.lastIndexOf(" ") : -1;

  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

export function shortened(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  return `${cutAtWord(text, maxLength - ELLIPSIS.length)}${ELLIPSIS}`;
}

function cutAtSentence(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  const ends = Array.from(
    sentenceSegmenter.segment(text),
    ({ index, segment }) => index + segment.trimEnd().length,
  );
  const lastEnd = ends.findLast((end) => end <= maxLength);

  return lastEnd === undefined ? shortened(text, maxLength) : text.slice(0, lastEnd).trimEnd();
}

export function cleanUntrustedDescription(value: string | null | undefined): string | null {
  const text = cleanUntrustedText(value ?? "", Number.POSITIVE_INFINITY);
  return cutAtSentence(text, DESCRIPTION_MAX_LENGTH) || null;
}
