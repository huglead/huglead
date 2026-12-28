import { hostWithoutWww } from "@huglead/shared/utils";
import {
  isTitleTerm,
  isWorkTerm,
  NO_EMPLOYER_NAMES,
  NOT_STAFF_TERMS,
  TITLE_TERMS,
} from "../grading/headline-jobs.js";
import type { PersonName } from "../person-name.js";
import { companyTerms } from "../targeting/company-name.js";
import { parseWebUrl } from "../web-url.js";
import { siteInBio } from "./bio.js";
import { siteOf } from "./company-identity.js";
import type { Employer } from "./current-job.js";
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
  /(?<link>(?<![\p{L}\p{N}_.@/-])(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+[\p{Ll}\p{Lo}]{2,}(?![\p{L}\p{N}_@-])(?:\/\S*)?)|(?<end>[|,;:()[\]"\u201C\u201D/\r\n\u00B7\u2022]|\s[-\u2013\u2014+]\s|[.!?](?=\s|$)|\p{Extended_Pictographic})|(?<word>(?<![\p{L}\p{N}_])@[\p{L}\p{N}_][\p{L}\p{M}\p{N}_+#'\u2019]*|[\p{L}\p{N}][\p{L}\p{M}\p{N}+#'\u2019]*)|(?<at>@)/gu;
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
const JOB_TERMS: ReadonlySet<string> = new Set([...TITLE_TERMS, "work", "working", "works"]);
const LINKING_WORDS: ReadonlySet<string> = new Set(["at", "of", "on"]);
const AFTER_A_HANDLE: ReadonlySet<string> = new Set([
  ...AFTER_A_NAME,
  ...OWNER_WORDS,
  "and",
  "for",
  "helping",
]);
// All that may stand before somebody's own job. Any other word can make it about another person, as in
// "I interviewed the founder of", so in doubt there is no job.
const BEFORE_OWN_JOB: ReadonlySet<string> = new Set([
  "a",
  "also",
  "am",
  "an",
  "and",
  "currently",
  "i",
  "im",
  "just",
  "now",
  "proud",
  "proudly",
  "solo",
  "still",
  "we",
  "were",
]);
const ABOUT_THEMSELVES: ReadonlySet<string> = new Set(["am", "im"]);
const NOT_THEIR_OWN: ReadonlySet<string> = new Set(["advisor", "partner", "to"]);
const MAKERS: ReadonlySet<string> = new Set(["creator", "maker"]);
const FOUNDER_WORDS: ReadonlySet<string> = new Set([
  ...MAKERS,
  "building",
  "built",
  "ceo",
  "cofounder",
  "created",
  "founded",
  "founder",
  "made",
  "making",
  "owner",
]);
const HANDLE = /^@\w{1,15}$/;
const LEADS_ON = /^[:(]$/;
const GOES_ON = /^(?:[,;:([\]"\u201C\u201D/]|\s[-\u2013\u2014+]\s)$/;
const NOT_THEMSELVES = /\b(?:fan|parody|satire|unofficial)\b/i;
// Stands before a job for the words that led to it: "Past guests:" makes the job somebody else's.
const LED_TO: Word = { isLikeAName: false, isMention: false, site: null, term: "", text: "" };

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

// "Past guests: CEO of" and "My husband, founder of" are about somebody else. "CEO:" and "Now:" are not.
function isLeadingOn(words: readonly Word[], mark: string): boolean {
  const terms = words.map(({ term }) => term);
  const isJob = terms.slice(-1).some((term) => TITLE_TERMS.has(term) || OWNER_WORDS.has(term));
  const isAboutOthers = terms.some((term) => !BEFORE_OWN_JOB.has(term));
  const isLead = LEADS_ON.test(mark) || (terms[0] === "my" && GOES_ON.test(mark));

  return isAboutOthers && !isJob && isLead;
}

function phrasesIn(text: string): Word[][] {
  let words: Word[] = [];
  const phrases = [words];
  let isLedTo = false;
  const stated = text.replace(JOB_LABELS, "$1 of ").replace(EXPERIENCE_LABEL, " at ");

  for (const { 0: token, groups = {} } of stated.matchAll(TOKENS)) {
    const isMention = token.length > 1 && token.startsWith("@");

    if (groups["end"] === undefined) {
      words.push({
        isLikeAName: isMention || groups["link"] !== undefined || LIKE_A_NAME.test(token),
        isMention,
        site: groups["link"] === undefined ? null : linkedSiteOf(token),
        term: token === "@" ? "at" : squashed(token),
        text: token,
      });
    } else {
      isLedTo = (isLedTo && GOES_ON.test(token)) || isLeadingOn(words, token);
      words = isLedTo ? [LED_TO] : [];
      phrases.push(words);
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

function statedIn(words: readonly Word[]): readonly Word[] {
  const doubt = words.findIndex(({ term }) => NOT_STAFF_TERMS.has(term));
  return doubt === -1 ? words : words.slice(0, doubt);
}

// "Founder of Acme", "Building Acme", "at Acme" and "@Acme" after a job name a company. "On Acme" doesn't.
export function claims(text: string | null, companies: readonly string[]): boolean {
  return phrasesIn(text ?? "")
    .map(statedIn)
    .some((words) => words.some((_, start) => isNamedAt(words, start, companies)));
}

// "Head of AI" is one job, and "assistant of the CEO" is about two people.
function isInTitle(terms: readonly string[], index: number): boolean {
  const [before = "", term = "", after = ""] = [terms[index - 1], terms[index], terms[index + 1]];

  if (term === "the") {
    return ABOUT_THEMSELVES.has(before);
  }

  return term === "of"
    ? isTitleTerm(before) && !OWNER_WORDS.has(after)
    : (isTitleTerm(term) || JOB_TERMS.has(term) || OWNER_WORDS.has(term)) &&
        !NOT_THEIR_OWN.has(term);
}

// The job that a bio gives right before a company: "Proud founder of", "Head of AI at" and "building" are
// about the person. "My co-founder", "suing the founder of" and "founder speaking at" are not.
function ownJobBefore(words: readonly Word[], start: number): string | null {
  if (!isAfterClaim(words, start)) {
    return null;
  }

  const before = words.slice(0, start).map(({ term }) => term);
  const [link = null] = before.slice(-1).filter((term) => LINKING_WORDS.has(term));
  const terms = link === null ? before : before.slice(0, -1);
  const job = terms.findLast(
    (term) => JOB_TERMS.has(term) || (link !== "at" && OWNER_WORDS.has(term)),
  );
  const title = terms.findIndex((term) => !BEFORE_OWN_JOB.has(term));
  const isOwn = terms.every((_, index) => index < title || isInTitle(terms, index));

  return job !== undefined && isOwn ? job : null;
}

function isAfterOwnJob(words: readonly Word[], start: number): boolean {
  const [before = ""] = words.slice(start - 1, start).map(({ term }) => term);
  return ownJobBefore(words, start) !== null && !MAKERS.has(before);
}

function ownPhrasesIn(bio: string | null): (readonly Word[])[] {
  return NOT_THEMSELVES.test(bio ?? "") ? [] : phrasesIn(bio ?? "").map(statedIn);
}

// Whether a bio calls the person a founder or maker of one of these. An employer is not their own.
export function isMakerOf(bio: string | null, companies: readonly string[]): boolean {
  return ownPhrasesIn(bio).some((words) =>
    words.some(
      (_, start) =>
        FOUNDER_WORDS.has(ownJobBefore(words, start) ?? "") && isNamedAt(words, start, companies),
    ),
  );
}

// "Building @acme templates" is about a thing made for Acme, while "CEO @acme making templates" is at Acme.
function isWholeClaim(words: readonly Word[], start: number): boolean {
  const isAtWork = words
    .slice(start - 1, start)
    .some(({ term }) => term === "at" || TITLE_TERMS.has(term));
  const next = words[start + 1];

  return (
    isAtWork ||
    next === undefined ||
    next.isMention ||
    next.site !== null ||
    AFTER_A_HANDLE.has(next.term)
  );
}

function employerAt({ isMention, site, text }: Word, person: KnownPerson): Employer | null {
  if (isMention) {
    const name = HANDLE.test(text) ? text.slice(1).replaceAll("_", " ").trim() : "";
    return name === "" || isWholeName(name, person) ? null : { domain: null, name };
  }

  const domain = site === null || isWholeName(site, person) ? null : siteInBio(text);
  return domain === null ? null : { domain, name: null };
}

// The account or site that a bio names right after the person's own job: "CEO of @acme_labs", "Founder @
// acme.dev". A handle is not how a company writes its name, so this is only good to search with.
export function companyInBio(bio: string | null, name: PersonName): Employer | null {
  const [employer = null] = ownPhrasesIn(bio)
    .flatMap((words) =>
      words.filter((_, start) => isAfterOwnJob(words, start) && isWholeClaim(words, start)),
    )
    .flatMap((word) => employerAt(word, { handle: null, name }) ?? []);

  return employer;
}
