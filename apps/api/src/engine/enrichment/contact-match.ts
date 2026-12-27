import { engineConstants } from "../constants.js";
import { searchable } from "../lead-keys.js";
import { typedNameOf } from "../person-name.js";
import { isReadableLinkedIn, isXPerson } from "../person.js";
import type { ContactClues } from "./contact-clues.js";
import { type CurrentJob, isJobAt } from "./current-job.js";

interface KnownPerson {
  jobs: ReadonlyArray<Pick<CurrentJob, "companyDomain" | "companyName">>;
  name: string | null;
  profileUrls: readonly string[];
}

interface Candidate extends KnownPerson {
  score: number;
}

const { byName, known } = engineConstants.personMatchThresholds;
const SHORT_NAME_MIN_LENGTH = 2;
const APOSTROPHES = /['’]/g;

function isShortFor(short: string, long: string): boolean {
  return short.length >= SHORT_NAME_MIN_LENGTH && long.startsWith(short);
}

function wordsOf(name: string | null): string[] {
  return searchable(name ?? "")
    .replace(APOSTROPHES, "")
    .split(" ");
}

function hasLastName(words: readonly string[], last: string): boolean {
  return wordsOf(last).every((word) => words.includes(word));
}

function hasName(candidate: string | null, { first, last }: NonNullable<ContactClues["name"]>) {
  const words = wordsOf(candidate);
  const [firstName = ""] = wordsOf(first);

  return (
    hasLastName(words, last) &&
    words.some((word) => isShortFor(word, firstName) || isShortFor(firstName, word))
  );
}

function worksAt({ jobs }: KnownPerson, employer: ContactClues["employer"]): boolean {
  return jobs.some((job) => isJobAt(job, employer));
}

export function hasOtherLastName(found: string | null, typed: string): boolean {
  const { last } = typedNameOf(typed);
  return last !== null && !hasLastName(wordsOf(found), last);
}

function isEmployerSent({ domain, name }: ContactClues["employer"]): boolean {
  return domain !== null || name !== null;
}

export function isMatchedByAddress({ employer, linkedinUrl, name }: ContactClues): boolean {
  return linkedinUrl !== null && (name === null || !isEmployerSent(employer));
}

function isNamedAtEmployer({ employer, name }: ContactClues, person: KnownPerson): boolean {
  return name !== null && hasName(person.name, name) && worksAt(person, employer);
}

export function describesPerson(clues: ContactClues, person: KnownPerson): boolean {
  const hasAddress = [clues.linkedinUrl, clues.xUrl].some(
    (url) => url !== null && person.profileUrls.includes(url),
  );

  return hasAddress || isNamedAtEmployer(clues, person);
}

export function isPersonAskedFor(clues: ContactClues, candidate: Candidate): boolean {
  const { employer, linkedinUrl, name, xUrl } = clues;
  const { jobs, profileUrls, score } = candidate;
  const hasOtherX = xUrl !== null && !profileUrls.includes(xUrl) && profileUrls.some(isXPerson);

  if (score < known || hasOtherX) {
    return false;
  }

  const hasOtherLinkedIn =
    linkedinUrl !== null &&
    isReadableLinkedIn(linkedinUrl) &&
    !profileUrls.includes(linkedinUrl) &&
    profileUrls.some(isReadableLinkedIn);

  if (hasOtherLinkedIn) {
    return isNamedAtEmployer(clues, candidate);
  }

  if (describesPerson(clues, candidate)) {
    return true;
  }

  const isNamed = name !== null && hasName(candidate.name, name);
  const isEmployerOpen =
    !isEmployerSent(employer) ||
    jobs.every(({ companyDomain, companyName }) => companyDomain === null && companyName === null);

  return linkedinUrl === null
    ? isNamed && isEmployerOpen && score >= byName
    : isMatchedByAddress(clues) && (name === null || isNamed);
}
