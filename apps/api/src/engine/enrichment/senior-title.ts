import { heldPartOf, seatOf } from "./current-job.js";

const OF_SOMEONE_ELSE = /\b(?:to|(?:assistants?|office)\s(?:for|of))\s(?!market\b).*$/i;

const OTHER_MEANING = new RegExp(
  [
    "\\bhead\\s(?:&|and)\\sneck\\b",
    "\\b(?:director|president)[\\s,–-]+(?:(?:advisory|executive)\\s)?board\\b(?!\\s(?:member|relations)\\b)",
    "(?<!\\b(?:equity|founding|general|managing|senior)\\s)\\bpartner\\s?(?:&|/|\\band\\b)\\s?(?:alliances?|channel|customer|sales)\\b",
  ].join("|"),
  "gi",
);

const BETWEEN_ROLES = /[^\p{L}\p{M}\p{N}\s'’-]|\s-\s|\band\b/iu;
const FIELD_OF_WORK = /\s(?:at|for|in|of)\s.*$/i;

const NOT_IN_CHARGE =
  /\b(?:apprentice|assistants?|former|interns?|retired|students?(?!\s(?:affairs|experience|life|services|success)\b)|trainees?)\b/i;

const START = "(?<![\\p{L}\\p{M}\\p{N}])";
const END = "(?![\\p{L}\\p{M}\\p{N}])";
const NOT_A_PRIZE = "(?!['’]s\\b|\\sclub\\b)";
const WITHOUT_A_NOUN = "(?=$|-)";

const SENIOR = new RegExp(
  [
    `${START}(?:c(?:[a-qs-z]|hr|is)o|chief|(?:co)?founder|directora?|president|[es]?vp)${END}${NOT_A_PRIZE}`,
    `(?<!\\b(?:account|application|data|platform|process|product|project|risk|service|solution|system)\\s)${START}owner${END}${NOT_A_PRIZE}(?!\\s(?:relations|representative|services)\\b)`,
    `${START}(?:cro|head)${WITHOUT_A_NOUN}`,
    `(?:^|\\b(?:equity|founding|general|managing|senior)\\s)partner${WITHOUT_A_NOUN}`,
  ].join("|"),
  "iu",
);

export function isSeniorTitle(title: string): boolean {
  const parts = heldPartOf(title.replaceAll(".", "").replace(OF_SOMEONE_ELSE, ""))
    .replace(OTHER_MEANING, ",")
    .split(BETWEEN_ROLES)
    .map((part) => part.replace(FIELD_OF_WORK, "").trim());
  const lead = parts.findIndex((part) => SENIOR.test(part) && seatOf(part) !== "side");

  return lead !== -1 && !parts.slice(0, lead + 1).some((part) => NOT_IN_CHARGE.test(part));
}
