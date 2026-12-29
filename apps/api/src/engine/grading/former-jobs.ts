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

// "CTO (and founder) at Nova" is one clause.
const CLAUSE_SEPARATORS =
  /([,;]|\((?![^()]*\)\s*(?:@|(?:at|of)\s))|\)(?!\s*(?:@|(?:at|of)\s))|\.\s|\s[-–—]\s)/i;
const WORD_START = String.raw`(?<![\p{L}\p{N}])`;
const WORD_END = String.raw`(?![\p{L}\p{N}])`;
const ONLY_SIGNS = String.raw`[^\p{L}\p{N}]*`;
const FORMER = `(?:ex|former|formerly|past|prev|previous|previously|retired|was)${WORD_END}`;
const UNTIL = `(?:until|till)${WORD_END}`;
const NOW = `${WORD_START}(?:current|currently|now)${WORD_END}`;
const AND = String.raw`(?:${WORD_START}and|[&/+])\s*`;
const NOT_AT_WORK = [...NOT_STAFF_TERMS, "previous", "retired", "was"].join("|");

// "(ex-Nova)", but not "(former)", which is about the job before it.
const FORMER_ASIDE = new RegExp(
  String.raw`\([^\p{L}\p{N}()]*${FORMER}[^\p{L}\p{N}()]*[\p{L}\p{N}][^()]*\)`,
  "giu",
);
const FROM_NOW = new RegExp(`${NOW}.*`, "isu");
const IS_RETIRED = new RegExp(String.raw`^${ONLY_SIGNS}(?:now\s+)?retired${ONLY_SIGNS}$`, "iu");
// "Previous roles: CTO at Nova, VP Sales at Heron" or "Previously, CTO at Nova".
const STARTS_FORMER_JOBS = new RegExp(
  String.raw`^${ONLY_SIGNS}${FORMER}(?:(?:\s+\p{L}+){0,2}\s*:|\s*(?:[,;.]|[-–—]\s))`,
  "iu",
);
const ENDS_FORMER_JOBS = new RegExp(String.raw`^\.\s$|${NOW}`, "iu");
const HAS_ENDED = new RegExp(`${WORD_START}${UNTIL}`, "iu");
// What follows "CTO at Nova" in "CTO at Nova (until 2023)" or "CTO at Nova (former)".
const SAYS_IT_ENDED = new RegExp(
  String.raw`^(?:[^\p{L}\p{N}.]*${UNTIL}|\(${ONLY_SIGNS}${FORMER}${ONLY_SIGNS}\))`,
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

      return isListedAsFormer(index) || HAS_ENDED.test(part) || SAYS_IT_ENDED.test(following)
        ? fromNow(part)
        : part.replace(FORMER_JOB, "|");
    })
    .join("");
}

/** A headline without its former jobs: "CTO at Orbit, past VP Sales at Nova" says "CTO at Orbit". */
export function withoutFormerJobs(headline: string | null): string {
  const sections = (headline ?? "").replace(FORMER_ASIDE, "").split(SECTION_SEPARATORS);
  const isRetired = sections
    .flatMap((section) => section.split(CLAUSE_SEPARATORS))
    .some((clause) => IS_RETIRED.test(clause));

  return sections.map(isRetired ? fromNow : currentJobsIn).join("|");
}
