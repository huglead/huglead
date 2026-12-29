export const SECTION_SEPARATORS = /[|·•\r\n]/;
export const NOT_STAFF_TERMS: ReadonlySet<string> = new Set([
  "ex",
  "former",
  "formerly",
  "previously",
  "prev",
  "looking",
  "trying",
  "using",
]);

/** Stands where a former job stood, so that what is said about it is not held against the next one. */
export const FORMER_MARK = "\u2020";

// "CTO (and founder) at Nova" is one clause.
export const CLAUSE_SIGNS =
  String.raw`[,;]|\((?![^()]*\)\s*(?:@|(?:at|of)\s))|\)(?!\s*(?:@|(?:at|of)\s))` +
  String.raw`|\s[-\u2013\u2014]\s`;
const CLAUSE_SEPARATORS = new RegExp(String.raw`(${CLAUSE_SIGNS}|\.\s)`, "iu");
const WORD_START = String.raw`(?<![\p{L}\p{N}])`;
const WORD_END = String.raw`(?![\p{L}\p{N}])`;
const ONLY_SIGNS = String.raw`[^\p{L}\p{N}]*`;
const FORMER = `(?:ex|former|formerly|past|prev|previous|previously|retired|was)${WORD_END}`;
const UNTIL = `(?:until|till)${WORD_END}`;
const NOW = `${WORD_START}(?:current|currently|now)${WORD_END}`;
const AND = String.raw`(?:${WORD_START}and|[&/+])\s*`;
// "Was CTO at Nova", but not "CTO at Nova, was acquired by Orbit", which is about the same job.
const WAS = String.raw`was(?!\s+(?:\p{L}+ed|bought|shut|sold)${WORD_END})`;
const NOT_AT_WORK = [...NOT_STAFF_TERMS, "previous", "retired", WAS].join("|");

// "(ex-Nova)", but not "(former)", which is about the job before it.
const FORMER_ASIDE = new RegExp(
  String.raw`\([^\p{L}\p{N}()]*${FORMER}[^\p{L}\p{N}()]*[\p{L}\p{N}][^()]*\)`,
  "giu",
);
const FROM_NOW = new RegExp(`${NOW}.*`, "isu");
const ONLY_FORMER = new RegExp(`^${ONLY_SIGNS}${FORMER}${ONLY_SIGNS}$`, "iu");
const IS_RETIRED = new RegExp(String.raw`^${ONLY_SIGNS}(?:now\s+)?retired${ONLY_SIGNS}$`, "iu");
// "Previous roles: CTO at Nova, VP Sales at Heron" or "Previously, CTO at Nova".
const STARTS_FORMER_JOBS = new RegExp(
  String.raw`^${ONLY_SIGNS}${FORMER}(?:(?:\s+\p{L}+){0,2}\s*:|\s*(?:[,;.]|[-–—]\s))`,
  "iu",
);
const ENDS_FORMER_JOBS = new RegExp(String.raw`^\.\s$|${NOW}`, "iu");
const HAS_JOB = new RegExp(`${WORD_START}(?:at|of)${WORD_END}|@`, "iu");
const HAS_ENDED = new RegExp(`${WORD_START}${UNTIL}`, "iu");
// "CTO at Nova previously".
const ENDS_AS_FORMER = new RegExp(
  String.raw`[\p{L}\p{N}][^\p{L}\p{N}]+${FORMER}${ONLY_SIGNS}$`,
  "iu",
);
// What follows "CTO at Nova" in "CTO at Nova (until 2023)" or "CTO at Nova - former".
const SAYS_IT_ENDED = new RegExp(
  String.raw`^[^\p{L}\p{N}.]*(?:${UNTIL}|${FORMER}[^\p{L}\p{N}:]*$)`,
  "iu",
);
// "past" is also a preposition: "past CTO at Nova", but "helping teams get past quota".
const FORMER_JOB = new RegExp(
  `(?:(?:${AND})?${WORD_START}(?:${NOT_AT_WORK})|(?:(?<=^${ONLY_SIGNS})|${AND})past)${WORD_END}(?:(?!${NOW}).)*`,
  "gisu",
);

function fromNow(text: string): string {
  return FROM_NOW.exec(text)?.[0] ?? "";
}

function currentJobsIn(section: string): string {
  const parts = section.split(CLAUSE_SEPARATORS);
  const isClause = (index: number) => index % 2 === 0;
  const start = parts.findIndex(
    (part, index) => isClause(index) && STARTS_FORMER_JOBS.test(part + (parts[index + 1] ?? "")),
  );
  const isListedAsFormer = (index: number) =>
    start !== -1 &&
    index >= start &&
    !parts.slice(start + 2, index).some((part) => ENDS_FORMER_JOBS.test(part));

  return parts
    .map((part, index) => {
      if (!isClause(index)) {
        return part;
      }

      const following = parts.slice(index + 1, index + 4).join("");
      const isOver =
        isListedAsFormer(index) ||
        (HAS_ENDED.test(part) && HAS_JOB.test(part)) ||
        ENDS_AS_FORMER.test(part) ||
        SAYS_IT_ENDED.test(following);

      return isOver ? FORMER_MARK + fromNow(part) : part.replace(FORMER_JOB, FORMER_MARK);
    })
    .join("");
}

/** The sections of a headline, with a mark in the place of each former job. */
export function markFormerJobs(headline: string | null): string[] {
  const sections = (headline ?? "")
    .replaceAll(FORMER_MARK, " ")
    .replace(FORMER_ASIDE, "")
    .split(SECTION_SEPARATORS);
  const isAllOver =
    sections.some((section) => ONLY_FORMER.test(section)) ||
    sections
      .flatMap((section) => section.split(CLAUSE_SEPARATORS))
      .some((clause) => IS_RETIRED.test(clause));

  return sections.map(isAllOver ? (section) => FORMER_MARK + fromNow(section) : currentJobsIn);
}

/** A headline without its former jobs: "CTO at Orbit, past VP Sales at Nova" says "CTO at Orbit". */
export function withoutFormerJobs(headline: string | null): string {
  return markFormerJobs(headline).join("|").replaceAll(FORMER_MARK, "|");
}
