const GENDERS = [
  {
    used: /\b(?:[Hh]e|[Hh]im|[Hh]is|[Hh]imself)\b/,
    stated: /\bhe\s*\/\s*(?:him|his|they|them)\b|\bthey\s*\/\s*(?:he|him)\b/i,
  },
  {
    used: /\b(?:[Ss]he|[Hh]er|[Hh]ers|[Hh]erself)\b/,
    stated: /\bshe\s*\/\s*(?:hers?|they|them)\b|\bthey\s*\/\s*(?:she|her)\b/i,
  },
];

export const PRONOUNS_MESSAGE =
  "Where you write about the person, use they/them or their name, never he or she, unless their name, headline or own words state their pronouns. A first name states none.";

export function guessesGender(
  text: string,
  selfDescriptions: ReadonlyArray<string | null | undefined>,
): boolean {
  return GENDERS.some(
    ({ stated, used }) =>
      used.test(text) && !selfDescriptions.some((description) => stated.test(description ?? "")),
  );
}
