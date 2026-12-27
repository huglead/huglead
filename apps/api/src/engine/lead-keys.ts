import type { LeadKeys } from "@huglead/db";

interface ShownLead {
  company: string | null;
  contact: string;
  position: string | null;
}

// Raise it when the same lead gets another name, position or company than before: the cron then
// rebuilds the keys that search and sort use, once per lead.
export const LEAD_KEYS_VERSION = 1;

const ACCENTS = /[\u0300-\u036f]/g;
const WHITESPACE = /\s+/g;
const PLAIN_LETTERS: Readonly<Record<string, string>> = {
  æ: "ae",
  đ: "d",
  ð: "d",
  ħ: "h",
  ı: "i",
  ł: "l",
  ø: "o",
  œ: "oe",
  ß: "ss",
  ŧ: "t",
  þ: "th",
  ς: "σ",
};

export function searchable(text: string): string {
  const lowerCased = text.normalize("NFKD").replace(ACCENTS, "").toLowerCase();

  return Object.entries(PLAIN_LETTERS)
    .reduce((plain, [letter, replacement]) => plain.replaceAll(letter, replacement), lowerCased)
    .normalize("NFC")
    .replace(WHITESPACE, " ")
    .trim();
}

export function leadKeysOf({ company, contact, position }: ShownLead): Omit<LeadKeys, "id"> {
  const shown = [contact, position, company].filter((text) => text !== null);

  return {
    companyKey: company === null ? null : searchable(company),
    contactKey: searchable(contact),
    searchKey: shown.map(searchable).join("\n"),
  };
}
