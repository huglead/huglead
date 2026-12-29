import { textTerms } from "../fingerprint.js";
import { companyTerms } from "../targeting/company-name.js";

interface StatedJob {
  employer: string;
  title: string;
}

function termSet(terms: string): ReadonlySet<string> {
  return new Set(terms.split(" "));
}

const TRAILING_OF = /\s+of$/i;
const BEFORE_WORDS = /^[^\p{L}\p{N}]+/u;
const HEADLINE_SEPARATORS = /[|,·•\r\n]/;
const JOB_TITLE_TERMS = termSet(
  "account administrator advisor ai and architecture art assistant b2b backend brand business " +
    "buyer channel client cloud co commercial communications community consultant content controller " +
    "coordinator copywriter counsel creative creator customer data deputy development devops " +
    "devrel digital editor enablement enterprise event events experience field finance financial " +
    "founding frontend full fullstack general global go group hr human information " +
    "infrastructure innovation inside insights it joint junior jr key learning legal lifecycle " +
    "machine managing market media ml mobile national of office officer operating organic paid " +
    "partnership partnerships people performance planner planning platform pr principal " +
    "procurement producer program programme project qa quality regional relations reliability " +
    "research resources revenue sales security senior seo site social software solutions sr " +
    "stack staff strategic strategist strategy supply systems talent technical technology test " +
    "the to transformation ui ux user visual web",
);
export const NOT_STAFF_TERMS = termSet("ex former formerly previously prev looking trying using");
export const TITLE_TERMS = termSet(
  "founder cofounder owner partner president vp svp evp chief ceo cto coo cfo cmo cpo cro ciso " +
    "head director manager lead engineer developer designer architect analyst scientist " +
    "researcher specialist associate representative rep executive recruiter marketer writer " +
    "advocate intern ae sdr bdr csm pm",
);
const JOB_NOUNS = termSet(
  "administrator assistant buyer consultant controller coordinator copywriter counsel editor " +
    "officer planner producer strategist",
);
const FUNCTION_NAMES = termSet(
  "sales marketing product growth engineering design support success operations ops finance",
);
const FUNCTION_TERMS = new Set([...FUNCTION_NAMES, ...termSet("work works working now currently")]);
const NO_JOB_TERMS = termSet(
  "about aspiring at coach coaching for help helping helps i mentor open retired seeking speaker student to we",
);
const NO_EMPLOYER_TERMS = termSet(
  "adviser advisor author b2b b2c board coach confidential consultant creator entrepreneur " +
    "freelance freelancer host investor member mentor saas self speaker startup startups stealth " +
    "various",
);
const FOUNDERS = termSet("founder cofounder");
const COMPANY_HEADS = new Set([
  ...FOUNDERS,
  ...termSet("owner ceo cto coo cfo cmo cpo cro ciso officer"),
]);
const COMPANY_HEAD_TERMS = new Set([
  ...COMPANY_HEADS,
  ...termSet("and business chief co executive"),
]);
const NOT_ONE_COMPANY =
  /\s(?:&|and)\s|(?<![aiu]|\blab)s$|\b(?:agency|app|brand|community|company|consultancy|division|firm|practice|region|shop|software|store|studio|year)$/i;
const DOUBTFUL_TERMS = termSet(
  "acq acquired bankrupt closed currently defunct exit exited failed now retired shut sold until",
);
const YEAR = /\b(?:19|20)\d\d\b/;
export const NO_EMPLOYER_NAMES = new Set(["all costs", "heart", "home", "large", "night", "scale"]);
const COMPANY_END = /[()[\]/:;–—]|\s[-+]\s/;
const STAFF_PHRASES = ["at", "building", "ceo of", "cto of", "founder of", "owner of"].map(
  textTerms,
);
const NAME_WORD = String.raw`(?=[\p{N}&'’+-]*\p{L})[\p{Lu}\p{Lo}\p{N}][\p{L}\p{M}\p{N}&'’+-]*(?:\.[\p{L}\p{N}]+)*`;
const EMPLOYER =
  String.raw`(?<employer>${NAME_WORD}(?:\s+(?:(?:&|and|of|the)\s+)?${NAME_WORD}){0,4})` +
  String.raw`\.?\s*(?:$|[()\[\]/:;!?–—→\p{Extended_Pictographic}]|[-+]\s)`;
const JOB_AT_EMPLOYER = new RegExp(
  String.raw`^(?<job>[^@]*?)(?:\s[Aa]t\s+|\s*@\s*)${EMPLOYER}`,
  "u",
);
const HEAD_OF_COMPANY = new RegExp(String.raw`^(?<job>[^@]*?)\s+[Oo][Ff]\s+${EMPLOYER}`, "u");
const ONLY_JOB_AT = /^(?<title>[^@]+?)(?:\s+at\s+|\s*@\s*)(?<employer>.+)$/iu;
const ONLY_HEAD_OF = /^(?<title>[^@]+?)\s+of\s+(?<employer>.+)$/iu;
const MORE_THAN_A_TITLE = /[^\p{L}\p{N} &/+-]|\s-|-\s/u;

export function isWorkTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || FUNCTION_TERMS.has(term);
}

function hasNoneOf(terms: readonly string[], unwanted: ReadonlySet<string>): boolean {
  return !terms.some((term) => unwanted.has(term));
}

function piecesOf(headline: string | null): string[] {
  return (headline ?? "").split(HEADLINE_SEPARATORS);
}

export function jobsIn(headline: string | null, termsOf: (piece: string) => string[]): string[][] {
  return piecesOf(headline)
    .map((piece) => termsOf(piece.replaceAll("@", " at ")))
    .filter((terms) => hasNoneOf(terms, NOT_STAFF_TERMS))
    .flatMap((terms) => {
      const job = terms.findIndex(isWorkTerm);
      return job === -1 ? [] : [terms.slice(job)];
    });
}

export function isStaffOf(headline: string | null, company: readonly string[]): boolean {
  const name = company.join(" ");
  const endings = STAFF_PHRASES.map((phrase) => ` ${[...phrase, name].join(" ")}`);

  return piecesOf(headline)
    .flatMap((piece) => piece.split(COMPANY_END))
    .map((piece) => textTerms(piece.replaceAll("@", " at ")))
    .filter((terms) => hasNoneOf(terms, NOT_STAFF_TERMS))
    .map((terms) => terms.join(" "))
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

function jobAtEmployer(piece: string): StatedJob[] {
  const { employer = "", job = "" } = JOB_AT_EMPLOYER.exec(piece)?.groups ?? {};
  const title = job.replace(TRAILING_OF, "");
  const isStated = isStatedJob(textTerms(title)) && isEmployerName(textTerms(employer));

  return isStated ? [{ employer, title }] : [];
}

function isCompanyHead(job: readonly string[]): boolean {
  return COMPANY_HEADS.has(job.at(-1) ?? "") && job.every((term) => COMPANY_HEAD_TERMS.has(term));
}

function headOfCompany(piece: string): StatedJob[] {
  const { employer = "", job: title = "" } = HEAD_OF_COMPANY.exec(piece)?.groups ?? {};
  const job = textTerms(title);
  const name = textTerms(employer);
  const hasLegalForm = companyTerms(employer).length < name.length;
  const isFounded = job.some((term) => FOUNDERS.has(term)) && !NOT_ONE_COMPANY.test(employer);
  const isStated = isCompanyHead(job) && isEmployerName(name) && (hasLegalForm || isFounded);

  return isStated ? [{ employer, title }] : [];
}

function isDoubtful(headline: string | null): boolean {
  return !hasNoneOf(textTerms(headline ?? ""), DOUBTFUL_TERMS) || YEAR.test(headline ?? "");
}

function statedJobIn(headline: string | null): StatedJob | undefined {
  const pieces = piecesOf(headline).filter((piece) => hasNoneOf(textTerms(piece), NOT_STAFF_TERMS));
  const [first] = [
    ...pieces.flatMap(jobAtEmployer),
    ...(isDoubtful(headline) ? [] : pieces.flatMap(headOfCompany)),
  ];

  return first;
}

export function statedEmployer(headline: string | null): string | null {
  return statedJobIn(headline)?.employer ?? null;
}

export function isTitleTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || JOB_TITLE_TERMS.has(term) || FUNCTION_NAMES.has(term);
}

function onlyJobIn(
  headline: string,
  pattern: RegExp,
  isJob: (title: readonly string[]) => boolean,
): string[] {
  const { employer = "", title = "" } = pattern.exec(headline)?.groups ?? {};
  const isOnlyJob =
    !MORE_THAN_A_TITLE.test(title) &&
    isJob(textTerms(title)) &&
    !NO_EMPLOYER_NAMES.has(companyTerms(employer).join(" "));

  return isOnlyJob ? [employer] : [];
}

/**
 * The company of a headline that says nothing but one job, such as "VP Sales at Orbit". Whatever
 * follows the name is part of it, so "VP Sales at Orbit | At Nova now" names no company anybody has.
 */
export function onlyEmployerIn(headline: string | null): string | null {
  const text = (headline ?? "").trim();
  const [employer = null] = [
    ...onlyJobIn(text, ONLY_JOB_AT, (title) => isStatedJob(title) && title.every(isTitleTerm)),
    ...onlyJobIn(text, ONLY_HEAD_OF, isCompanyHead),
  ];

  return employer;
}

export function statedJobTitle(headline: string | null): string | null {
  const title = (statedJobIn(headline)?.title ?? "").replace(BEFORE_WORDS, "");
  const terms = textTerms(title);

  return terms.some((term) => TITLE_TERMS.has(term)) && terms.every(isTitleTerm) ? title : null;
}
