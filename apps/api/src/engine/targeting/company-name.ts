import { companyLegalForms } from "@huglead/shared/constants";
import { textTerms } from "../fingerprint.js";

const LONGEST_LEGAL_FORM = ["GmbH", "&", "Co.", "KG"].length;
const FORMS_THAT_ARE_WORDS: ReadonlySet<string> = new Set(["corporation", "limited"]);
const NAME_WORD = String.raw`[\p{L}\p{M}\p{N}]+(?:[.'’_-][\p{L}\p{M}\p{N}]+)*`;
const ONE_NAME = new RegExp(String.raw`^${NAME_WORD}(?: ${NAME_WORD})*\.?$`, "u");

function isLegalForm(words: readonly string[]): boolean {
  return companyLegalForms.includes(words.join("").replaceAll(".", "").toLowerCase());
}

function withoutLegalForms(words: readonly string[]): readonly string[] {
  const tail = words.slice(-LONGEST_LEGAL_FORM);
  const start = tail.findIndex((_, index) => isLegalForm(tail.slice(index)));

  return start === -1 ? words : withoutLegalForms(words.slice(0, start - tail.length));
}

export function companyTerms(name: string): string[] {
  const words = name
    .normalize("NFKC")
    .split(/[\s,]+/)
    .filter((word) => word !== "");
  const endsInWord = FORMS_THAT_ARE_WORDS.has(words.at(-1) ?? "");
  const terms = endsInWord ? [] : textTerms(withoutLegalForms(words).join(" "));

  return terms.length === 0 || isLegalForm(terms) ? textTerms(name) : terms;
}

/** Whether a text is a single name, with nothing to part it but a comma before its legal form. */
export function isOneName(text: string): boolean {
  return ONE_NAME.test(withoutLegalForms(text.split(" ")).join(" ").replace(/,$/, ""));
}

/** Whether two names are one name, however it is spaced: "OpenAI" and "Open AI, Inc.". */
export function isSameCompanyName(left: string, right: string): boolean {
  const name = companyTerms(left).join("");
  return name !== "" && name === companyTerms(right).join("");
}
