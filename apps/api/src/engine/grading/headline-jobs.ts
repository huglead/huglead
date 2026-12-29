import { textTerms } from "../fingerprint.js";
import { companyTerms } from "../targeting/company-name.js";
import { SECTION_SEPARATORS, withoutFormerJobs } from "./former-jobs.js";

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
const AT = /(?<![\p{L}\p{N}])at\s+/giu;
// What often follows a title and a comma without being a company: "Product Manager, Remote".
const AFTER_TITLE_TERMS = termSet(
  "ads education energy fintech healthcare hybrid international media onsite outreach payments " +
    "remote retail worldwide",
);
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

export function isWorkTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || FUNCTION_TERMS.has(term);
}

function hasNoneOf(terms: readonly string[], unwanted: ReadonlySet<string>): boolean {
  return !terms.some((term) => unwanted.has(term));
}

function currentPiecesOf(headline: string | null): string[] {
  return withoutFormerJobs(headline).split(HEADLINE_SEPARATORS);
}

function employersAt(piece: string): string[] {
  return Array.from(piece.matchAll(AT), ({ 0: at, index }) => ({
    after: piece.slice(index + at.length),
    before: textTerms(piece.slice(0, index)),
  }))
    .filter(({ before }) => before.some(isWorkTerm))
    .flatMap(({ after }) => [
      ...after.split(COMPANY_END).slice(0, 1),
      ...(LEADING_NAME.exec(after) ?? []),
    ]);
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
  const isStated = isCompanyHead(textTerms(title)) && isEmployerName(textTerms(employer));

  return isStated ? [{ employer, title }] : [];
}

function isDoubtful(headline: string | null): boolean {
  return !hasNoneOf(textTerms(headline ?? ""), DOUBTFUL_TERMS) || YEAR.test(headline ?? "");
}

function headedCompaniesIn(headline: string | null): StatedJob[] {
  return isDoubtful(headline) ? [] : currentPiecesOf(headline).flatMap(headOfCompany);
}

/** "CEO of Payments" may lead a department, so the name must be founded or have a legal form. */
function isSurelyCompany({ employer, title }: StatedJob): boolean {
  const hasLegalForm = companyTerms(employer).length < textTerms(employer).length;
  const isFounded = textTerms(title).some((term) => FOUNDERS.has(term));

  return hasLegalForm || (isFounded && !NOT_ONE_COMPANY.test(employer));
}

function statedJobIn(headline: string | null): StatedJob | undefined {
  const [first] = [
    ...currentPiecesOf(headline).flatMap(jobAtEmployer),
    ...headedCompaniesIn(headline).filter(isSurelyCompany),
  ];

  return first;
}

/** Every company a headline may name as its author's employer now, whether "at", "of" or "CTO, Orbit". */
export function employersIn(headline: string | null): string[] {
  const pieces = currentPiecesOf(headline).map((piece) => piece.replaceAll("@", " at "));
  const sections = withoutFormerJobs(headline).split(SECTION_SEPARATORS);

  return [
    ...pieces.flatMap(employersAt),
    ...sections.flatMap(employersAfterTitle),
    ...headedCompaniesIn(headline).map(({ employer }) => employer),
  ].filter((employer) => !NO_EMPLOYER_NAMES.has(companyTerms(employer).join(" ")));
}

export function statedEmployer(headline: string | null): string | null {
  return statedJobIn(headline)?.employer ?? null;
}

export function isTitleTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || JOB_TITLE_TERMS.has(term) || FUNCTION_NAMES.has(term);
}

export function statedJobTitle(headline: string | null): string | null {
  const title = (statedJobIn(headline)?.title ?? "").replace(BEFORE_WORDS, "");
  const terms = textTerms(title);

  return isJobTitle(terms) ? title : null;
}
