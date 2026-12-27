const WHITESPACE_REGEX = /\s+/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LETTERS_AND_DIGITS = /[\p{L}\p{N}]/gu;
const NO_LETTER = "?";

export function initialsOf(name: string): string {
  const words = name
    .split(WHITESPACE_REGEX)
    .map((word) => word.match(LETTERS_AND_DIGITS) ?? [])
    .filter((letters) => letters.length > 0);
  const [first, second] = words;

  if (first === undefined) {
    return NO_LETTER;
  }

  const initials =
    second === undefined ? first.slice(0, 2) : [...first.slice(0, 1), ...second.slice(0, 1)];
  return initials.join("").toUpperCase();
}

export function firstLetterOf(name: string): string {
  return LETTER_OR_DIGIT.exec(name)?.[0].toUpperCase() ?? NO_LETTER;
}
