import { hostWithoutWww } from "@huglead/shared/utils";
import { isWorkTerm, NO_EMPLOYER_NAMES, NOT_STAFF_TERMS } from "../grading/headline-jobs.js";
import type { PersonName } from "../person-name.js";
import { companyTerms } from "../targeting/company-name.js";
import { parseWebUrl } from "../web-url.js";
import { siteOf } from "./company-identity.js";
import { plainTerms, squashed } from "./plain-terms.js";

// What ties an address, a page or a text to one person or company. A name proves something only as the
// whole of it: all of a mailbox, all of a title's part, or all that a text claims. A part of a longer
// word or name belongs to somebody else, and in doubt nothing is proven.

export interface KnownPerson {
  handle: string | null;
  name: PersonName;
}

interface Word {
  isLikeAName: boolean;
  isMention: boolean;
  site: string | null;
  term: string;
  text: string;
}

const MAX_NAME_WORDS = 6;
const NAME_MAX_LENGTH = 100;
const END_DIGITS = /\d+$/;
const TITLE_PARTS = /\s[-\u2013\u2014]\s|[|\u00B7\u2022]|:\s/;
const NOTE_AT_END = /\s\([^()]*\)$/;
const JOB_LABELS = /\b(ceo|cofounder|cto|founder|owner)\s?[,:]\s/gi;
const EXPERIENCE_LABEL = /\bexperience:/gi;
const LIKE_A_NAME = /[\p{Lu}\p{Lo}\p{N}]/u;
const TOKENS =
  /(?<link>(?<![\p{L}\p{N}_.@/-])(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+[\p{Ll}\p{Lo}]{2,}(?![\p{L}\p{N}_@-])(?:\/\S*)?)|(?<end>[|,;:()[\]"\u201C\u201D/\r\n\u00B7\u2022]|\s[-\u2013\u2014+]\s|[.!?](?=\s|$)|\p{Extended_Pictographic})|(?<word>@?[\p{L}\p{N}][\p{L}\p{M}\p{N}+#'\u2019]*)|(?<at>@)/gu;
const AFTER_A_NAME: ReadonlySet<string> = new Set([
  "from",
  "in",
  "since",
  "that",
  "to",
  "where",
  "which",
  "with",
]);
const OWNER_WORDS: ReadonlySet<string> = new Set([
  "behind",
  "building",
  "built",
  "ceo",
  "cofounder",
  "created",
  "creator",
  "cto",
  "founded",
  "founder",
  "launched",
  "launching",
  "made",
  "maker",
  "making",
  "owner",
  "running",
]);

export function fullNameIn({ first, last }: PersonName): string | null {
  return first === null || last === null ? null : `${first} ${last}`;
}

export function isWholeName(text: string, { handle, name: { first, last } }: KnownPerson): boolean {
  const words = plainTerms(text);
  const whole = words.join("");

  if (whole !== "" && whole === squashed(handle ?? "")) {
    return true;
  }

  if (first === null || last === null) {
    return false;
  }

  const [given, family] = [squashed(first), squashed(last)];
  const initial = given.charAt(0);
  const short = [
    `${initial}${family}`,
    `${initial} ${family}`,
    `${family} ${initial}`,
    `${given} ${family.charAt(0)}`,
  ];
  const joined = [`${given}${family}`, `${family}${given}`];
  const letters = words.map((word) => word.replace(END_DIGITS, ""));

  return (
    short.includes(words.join(" ")) ||
    [letters.join(""), ...letters].some((word) => joined.includes(word)) ||
    plainTerms(`${first} ${last}`).every((word) => letters.includes(word))
  );
}

export function isBareName(text: string, { name: { first, last } }: KnownPerson): boolean {
  const whole = squashed(text);
  return whole !== "" && [first, last].some((name) => squashed(name ?? "") === whole);
}

// A page below somebody else's address says nothing about a company: jane.substack.com is not Substack.
export function siteNameOf(domain: string): string | null {
  const site = siteOf(domain);
  const [label = ""] = site.split(".");

  return site === hostWithoutWww({ hostname: domain }) ? squashed(label) : null;
}

function companyNameOf(text: string): string {
  return squashed(companyTerms(text).join(" "));
}

export function isSameName(name: string | null, companies: readonly string[]): boolean {
  return name !== null && name !== "" && companies.map(companyNameOf).includes(name);
}

export function isTitledAfter(title: string | null, companies: readonly string[]): boolean {
  return (title ?? "")
    .split(TITLE_PARTS)
    .filter((part) => part.length <= NAME_MAX_LENGTH)
    .some((part) => isSameName(companyNameOf(part.replace(NOTE_AT_END, "")), companies));
}

function linkedSiteOf(link: string): string | null {
  const url = parseWebUrl(link.includes("://") ? link : `https://${link}`);
  return url === null ? null : siteNameOf(url.hostname);
}

function phrasesIn(text: string): Word[][] {
  const phrases: Word[][] = [[]];
  const stated = text.replace(JOB_LABELS, "$1 of ").replace(EXPERIENCE_LABEL, " at ");

  for (const { 0: token, groups = {} } of stated.matchAll(TOKENS)) {
    const isMention = token.length > 1 && token.startsWith("@");

    if (groups["end"] === undefined) {
      phrases.at(-1)?.push({
        isLikeAName: isMention || groups["link"] !== undefined || LIKE_A_NAME.test(token),
        isMention,
        site: groups["link"] === undefined ? null : linkedSiteOf(token),
        term: token === "@" ? "at" : squashed(token),
        text: token,
      });
    } else {
      phrases.push([]);
    }
  }

  return phrases;
}

function isAfterClaim(words: readonly Word[], start: number): boolean {
  const [before = "", previous = ""] = [words[start - 1]?.term, words[start - 2]?.term];

  return (
    before === "at" ||
    OWNER_WORDS.has(before) ||
    (before === "of" && OWNER_WORDS.has(previous)) ||
    (before === "on" && previous === "working") ||
    (words[start]?.isMention === true && isWorkTerm(before))
  );
}

function isNamedAt(words: readonly Word[], start: number, companies: readonly string[]): boolean {
  const [first, ...rest] = words.slice(start, start + MAX_NAME_WORDS + 1);

  if (first?.isLikeAName !== true || !isAfterClaim(words, start)) {
    return false;
  }

  const end = rest.findIndex(({ site, term }) => site !== null || AFTER_A_NAME.has(term));
  const others = first.site === null ? rest.slice(0, end === -1 ? undefined : end) : [];
  const name = companyNameOf([first, ...others].map(({ text }) => text).join(" "));
  const isIdiom = words[start - 1]?.term === "at" && NO_EMPLOYER_NAMES.has(name);

  return !isIdiom && (isSameName(name, companies) || isSameName(first.site, companies));
}

// "Founder of Acme", "Building Acme", "at Acme" and "@Acme" after a job name a company. "On Acme" doesn't.
export function claims(text: string | null, companies: readonly string[]): boolean {
  return phrasesIn(text ?? "").some((words) => {
    const doubt = words.findIndex(({ term }) => NOT_STAFF_TERMS.has(term));
    const stated = doubt === -1 ? words : words.slice(0, doubt);

    return stated.some((_, start) => isNamedAt(stated, start, companies));
  });
}
