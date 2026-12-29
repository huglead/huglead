import { textTerms } from "../fingerprint.js";
import { CLAUSE_SIGNS, FORMER_MARK, markFormerJobs } from "./former-jobs.js";
import {
  AFTER_TITLE_TERMS,
  COMPANY_HEADS,
  isRoleTerm,
  isTitleTerm,
  isWorkTerm,
  NO_JOB_TERMS,
  termSet,
} from "./job-words.js";

/** One thing a headline says, such as "CTO at Orbit", and what it adds before the next job. */
export interface Statement {
  added: string[];
  /** The whole statement with what is added, as it is written. */
  source: string;
  text: string;
}

const HAS_CONTENT = new RegExp(String.raw`[\p{L}\p{N}${FORMER_MARK}]`, "u");
const ARROW = /[\u2190-\u21FF\u2794-\u27BF]|[-=]>/u;
const NUMBER = /^\p{N}+$/u;
const WORDS = /[\p{L}\p{N}][\p{L}\p{M}\p{N}.'\u2019-]*/gu;
const STARTS_SMALL = /^\p{Ll}/u;
const NOW = String.raw`(?:current|currently|now|today)(?![\p{L}\p{N}])`;
const HAS_NOW = new RegExp(String.raw`(?<![\p{L}\p{N}])${NOW}`, "iu");
const NOW_FIRST = new RegExp(String.raw`^[^\p{L}\p{N}]*${NOW}\s*:?`, "iu");
export const AT = /(?<![\p{L}\p{N}])at\s+|\s*@\s*/giu;
const HEAD_OF = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${[...COMPANY_HEADS].join("|")})\s+of\s`,
  "iu",
);
// A dot ends no statement after an abbreviation, as in "Director at St. Orbit".
const SEPARATORS = new RegExp(
  String.raw`(${CLAUSE_SIGNS}|(?<=[\p{L}\p{N}]{3})\.\s|(?=${FORMER_MARK})|(?<=${FORMER_MARK})` +
    String.raw`|(?<=[\p{L}\p{N}]\s)(?=${NOW}\s+\p{L}))`,
  "iu",
);

const IRREGULAR_PAST_TERMS = termSet(
  "became began brought built did drove gave got grew had held led left lost made met ran sold " +
    "spent taught took was went won wrote",
);
const PAST = /^\p{L}{2,}ed$/u;
/** Words that can end, date or deny what stands beside them. */
const DOUBTFUL_TERMS = termSet(
  "acq after ago alum alumna alumni alumnus bankrupt before between break defunct earlier ex exit " +
    "former formerly future incoming last later leave leaving moving never next no not old once " +
    "past prev previous previously quit sabbatical shut since then till until veteran",
);
const TIME_TERMS = termSet("from in present since till to today until");
const SENTENCE_TERMS = termSet(
  "a an are as be by from he her his is my our she that their they when while who with you your",
);
/** How people begin to tell what they do at work now: "helping teams sell". */
const PRESENT_WORK_TERMS = termSet(
  "automating building connecting creating delivering designing driving empowering enabling " +
    "growing helping leading making managing running scaling selling serving shaping solving " +
    "supporting teaching transforming working",
);
const PLAIN_TERMS = termSet("based contract for freelance in part saas time");
// "VP Sales at Orbit | Open to work" or "VP Sales at Orbit | Left to start Nova".
const NOT_THERE_NOW = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:open\s?to\s?work|unemployed|sabbatical|in transition|career break|laid off|time off` +
    String.raw`|left|quit|resigned|(?:join|leav|mov|start)(?:ed|ing)` +
    String.raw`|(?:available for|between|looking for|new|searching for|seeking)\s(?:\p{L}+\s){0,3}` +
    String.raw`(?:challenge|chapter|gig|jobs?|opportunit(?:y|ies)|positions?|roles?|work))(?![\p{L}\p{N}])`,
  "iu",
);

function isDoubtful(term: string): boolean {
  return (
    NUMBER.test(term) ||
    DOUBTFUL_TERMS.has(term) ||
    IRREGULAR_PAST_TERMS.has(term) ||
    (PAST.test(term) && !isTitleTerm(term))
  );
}

function isKnown(term: string): boolean {
  return isTitleTerm(term) || isRoleTerm(term) || isWorkTerm(term);
}

function hasJob(text: string): boolean {
  return (
    HEAD_OF.test(text) ||
    Array.from(text.matchAll(AT)).some(({ index }) =>
      textTerms(text.slice(0, index)).some((term) => isWorkTerm(term) || isRoleTerm(term)),
    )
  );
}

function saysOnlyWhen(text: string): boolean {
  const terms = textTerms(text);
  return terms.length > 0 && terms.every((term) => NUMBER.test(term) || TIME_TERMS.has(term));
}

function statementsIn(section: string): Statement[] {
  const statements: Statement[] = [];
  const parts = section.split(SEPARATORS);

  for (const [index, text] of parts.entries()) {
    const last = statements.at(-1);

    if (index % 2 === 1 || !HAS_CONTENT.test(text)) {
      if (last !== undefined) {
        last.source += text;
      }
    } else if (last === undefined || text === FORMER_MARK || hasJob(text) || NOW_FIRST.test(text)) {
      const isDated = last !== undefined && saysOnlyWhen(last.source);
      statements.push({ added: isDated ? [last.source] : [], source: text, text });
    } else {
      last.added.push(text);
      last.source += text;
    }
  }

  return statements;
}

function saysWhatIsNew({ text }: Statement): boolean {
  return (
    HAS_NOW.test(text) &&
    (hasJob(text) || NOW_FIRST.test(text)) &&
    !textTerms(text).includes("hiring")
  );
}

/**
 * What a headline says about its author's work now. Nothing when it says that they left or look for
 * work, and only what is new when it says that something is: "VP Sales at Orbit | Now at Nova".
 */
export function currentStatements(headline: string | null): Statement[] {
  const sections = markFormerJobs(headline);

  if (NOT_THERE_NOW.test(headline ?? "") || sections.some(saysOnlyWhen)) {
    return [];
  }

  const statements = sections.flatMap(statementsIn);
  const news = statements.filter(saysWhatIsNew);

  return news.length === 0 ? statements : news;
}

export function withoutNow(text: string): string {
  return text.replace(NOW_FIRST, "");
}

/** Whether words before a company are only a title, and not a story: "Scaled sales at Orbit". */
export function isPlainTitle(text: string): boolean {
  const title = withoutNow(text);
  const terms = textTerms(title);

  if (terms.length === 0) {
    return title !== text;
  }

  const isStory = terms.some(
    (term) => NO_JOB_TERMS.has(term) || SENTENCE_TERMS.has(term) || isDoubtful(term),
  );
  const isTitle = terms.some(isRoleTerm)
    ? terms.slice(0, 1).some(isKnown) || terms.slice(-1).some(isRoleTerm)
    : terms.every(isKnown);

  return isTitle && !isStory && !title.includes(":");
}

/** Whether what follows a job leaves it as it is: a tagline, a place, another title or a name. */
export function changesNothing(text: string): boolean {
  const terms = textTerms(text);

  if (ARROW.test(text) || terms.some(isDoubtful)) {
    return false;
  }

  return (
    terms.includes("hiring") ||
    terms.slice(0, 1).some((term) => PRESENT_WORK_TERMS.has(term)) ||
    Array.from(text.matchAll(WORDS), ([word]) => word)
      .filter((word) => STARTS_SMALL.test(word))
      .flatMap(textTerms)
      .every((term) => isKnown(term) || AFTER_TITLE_TERMS.has(term) || PLAIN_TERMS.has(term))
  );
}
