import { textTerms } from "../fingerprint.js";
import { companyTerms } from "../targeting/company-name.js";
import {
  AT,
  changesNothing,
  currentStatements,
  isPlainTitle,
  type Statement,
  withoutNow,
} from "./current-jobs.js";
import { withoutFormerJobs } from "./former-jobs.js";
import {
  AFTER_TITLE_TERMS,
  COMPANY_HEAD_TERMS,
  COMPANY_HEADS,
  FOUNDERS,
  isTitleTerm,
  isWorkTerm,
  JOB_NOUNS,
  NO_EMPLOYER_NAMES,
  NO_EMPLOYER_TERMS,
  NO_JOB_TERMS,
  TITLE_TERMS,
} from "./job-words.js";

interface StatedJob {
  employer: string;
  title: string;
}

const TRAILING_OF = /\s+of$/i;
const BEFORE_WORDS = /^[^\p{L}\p{N}]+/u;
const HEADLINE_SEPARATORS = /[|,·•\r\n]/;
const NOT_ONE_COMPANY =
  /\s(?:&|and)\s|(?<![aiu]|\blab)s$|\b(?:agency|app|brand|community|company|consultancy|division|firm|practice|region|shop|software|store|studio|year)$/i;
const COMPANY_END = /[()[\]/:;–—]|\s[-+]\s/;
const STAFF_PHRASES = ["at", "building", "ceo of", "cto of", "founder of", "owner of"].map(
  textTerms,
);
const NAME_WORD = String.raw`(?=[\p{N}&'’+-]*\p{L})[\p{Lu}\p{Lo}\p{N}][\p{L}\p{M}\p{N}&'’+-]*(?:\.[\p{L}\p{N}]+)*`;
const NAME = String.raw`${NAME_WORD}(?:\s+(?:(?:&|and|of|the)\s+)?${NAME_WORD}){0,4}`;
const WEBSITE = String.raw`[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+`;
const LEADING_NAME = new RegExp(`^(?:${NAME}|${WEBSITE})`, "u");
const STARTS_LIKE_A_NAME = new RegExp(String.raw`^\s*(?:[\p{Lu}\p{Lo}\p{N}]|${WEBSITE}\s*$)`, "u");
const EMPLOYER =
  String.raw`(?<employer>${NAME})` +
  String.raw`\.?\s*(?:$|[()\[\]/:;!?–—→\p{Extended_Pictographic}]|[-+]\s)`;
const JOB_AT_EMPLOYER = new RegExp(
  String.raw`^(?<job>[^@]*?)(?:\s[Aa]t\s+|\s*@\s*)${EMPLOYER}`,
  "u",
);
const HEAD_OF_COMPANY = new RegExp(String.raw`^(?<job>[^@]*?)\s+[Oo][Ff]\s+${EMPLOYER}`, "u");

function hasNoneOf(terms: readonly string[], unwanted: ReadonlySet<string>): boolean {
  return !terms.some((term) => unwanted.has(term));
}

function currentPiecesOf(headline: string | null): string[] {
  return withoutFormerJobs(headline).split(HEADLINE_SEPARATORS);
}

/** What follows a company must not end or change the job there: "VP Sales at Orbit (2019-2022)". */
function isCurrentAt(employer: string, { added, text }: Statement): boolean {
  const rest = text.slice(text.lastIndexOf(employer) + employer.length);
  return [rest, ...added].every(changesNothing);
}

function employersAt({ added, text }: Statement): string[] {
  return Array.from(text.matchAll(AT), ({ 0: at, index }) => ({
    after: text.slice(index + at.length),
    before: text.slice(0, index),
  }))
    .filter(({ before }) => textTerms(before).some(isWorkTerm) && isPlainTitle(before))
    .flatMap(({ after }) =>
      [...after.split(COMPANY_END).slice(0, 1), ...(LEADING_NAME.exec(after) ?? [])].filter(
        (employer) => [after.slice(employer.length), ...added].every(changesNothing),
      ),
    );
}

function isJobTitle(terms: readonly string[]): boolean {
  return terms.some((term) => TITLE_TERMS.has(term)) && terms.every(isTitleTerm);
}

function employersAfterTitle(section: string): string[] {
  const parts = section.split(",");

  return parts
    .flatMap((_, index) =>
      isJobTitle(textTerms(parts.slice(0, index).join(" "))) ? [parts.slice(index).join(",")] : [],
    )
    .filter((name) => {
      const terms = textTerms(name);

      return (
        STARTS_LIKE_A_NAME.test(name) &&
        isEmployerName(terms) &&
        !terms.every((term) => isTitleTerm(term) || AFTER_TITLE_TERMS.has(term))
      );
    });
}

export function isStaffOf(headline: string | null, company: readonly string[]): boolean {
  const name = company.join(" ");
  const endings = STAFF_PHRASES.map((phrase) => ` ${[...phrase, name].join(" ")}`);

  return currentPiecesOf(headline)
    .flatMap((piece) => piece.split(COMPANY_END))
    .map((piece) => textTerms(piece.replaceAll("@", " at ")).join(" "))
    .some(
      (text) =>
        text === name ||
        (!NO_EMPLOYER_NAMES.has(name) && endings.some((ending) => ` ${text}`.endsWith(ending))),
    );
}

function isStatedJob(job: readonly string[]): boolean {
  return (
    hasNoneOf(job, NO_JOB_TERMS) &&
    (job.some((term) => TITLE_TERMS.has(term)) ||
      job.slice(-1).some((term) => isWorkTerm(term) || JOB_NOUNS.has(term)))
  );
}

function isEmployerName(name: readonly string[]): boolean {
  return (
    hasNoneOf(name, NO_EMPLOYER_TERMS) &&
    hasNoneOf(name, TITLE_TERMS) &&
    !NO_EMPLOYER_NAMES.has(name.join(" "))
  );
}

function jobAtEmployer(statement: Statement): StatedJob[] {
  const { employer = "", job = "" } = JOB_AT_EMPLOYER.exec(statement.text)?.groups ?? {};
  const title = job.replace(TRAILING_OF, "");
  const isStated =
    isStatedJob(textTerms(title)) &&
    isPlainTitle(title) &&
    isEmployerName(textTerms(employer)) &&
    isCurrentAt(employer, statement);

  return isStated ? [{ employer, title }] : [];
}

function isCompanyHead(job: readonly string[]): boolean {
  return COMPANY_HEADS.has(job.at(-1) ?? "") && job.every((term) => COMPANY_HEAD_TERMS.has(term));
}

function headOfCompany(statement: Statement): StatedJob[] {
  const text = withoutNow(statement.text);
  const { employer = "", job: title = "" } = HEAD_OF_COMPANY.exec(text)?.groups ?? {};
  const isStated =
    isCompanyHead(textTerms(title)) &&
    isEmployerName(textTerms(employer)) &&
    isCurrentAt(employer, statement);

  return isStated ? [{ employer, title }] : [];
}

/** "CEO of Payments" may lead a department, so the name must be founded or have a legal form. */
function isSurelyCompany({ employer, title }: StatedJob): boolean {
  const hasLegalForm = companyTerms(employer).length < textTerms(employer).length;
  const isFounded = textTerms(title).some((term) => FOUNDERS.has(term));

  return hasLegalForm || (isFounded && !NOT_ONE_COMPANY.test(employer));
}

function statedJobIn(headline: string | null): StatedJob | undefined {
  const statements = currentStatements(headline);
  const [first] = [
    ...statements.flatMap(jobAtEmployer),
    ...statements.flatMap(headOfCompany).filter(isSurelyCompany),
  ];

  return first;
}

/**
 * Every company a headline clearly names as its author's employer now, whether "at", "of" or "CTO,
 * Orbit". A headline that leaves room for doubt names none: a lookup of the profile tells.
 */
export function employersIn(headline: string | null): string[] {
  return currentStatements(headline)
    .flatMap((statement) => [
      ...employersAt(statement),
      ...employersAfterTitle(statement.source),
      ...headOfCompany(statement).map(({ employer }) => employer),
    ])
    .filter((employer) => !NO_EMPLOYER_NAMES.has(companyTerms(employer).join(" ")));
}

export function statedEmployer(headline: string | null): string | null {
  return statedJobIn(headline)?.employer ?? null;
}

export function statedJobTitle(headline: string | null): string | null {
  const title = (statedJobIn(headline)?.title ?? "").replace(BEFORE_WORDS, "");
  const terms = textTerms(title);

  return isJobTitle(terms) ? title : null;
}
