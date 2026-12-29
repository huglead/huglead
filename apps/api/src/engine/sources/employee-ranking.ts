import type { CompetitorEmployeeData } from "@huglead/db";
import { nameWords, sharesName } from "../enrichment/company-identity.js";
import { seatOf } from "../enrichment/current-job.js";
import { competitorDomain, textTerms } from "../fingerprint.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { searchable } from "../lead-keys.js";
import { canonicalProfileUrl, isLinkedInPerson, linkedInMemberUrl } from "../person.js";
import { isEmployedAt } from "../targeting/employer.js";
import { cleanUntrustedField, cleanUntrustedText, FIELD_MAX_LENGTH } from "../untrusted-text.js";
import type { OwnPost } from "./linkedin-engager.js";
import type { FoundEmployee } from "./linkedin-treg.js";

interface CompanyPage {
  domain: string;
  linkedinUrl: string;
}

export interface EmployerPage extends CompanyPage {
  name: string;
}

export interface Candidate {
  name: string;
  role: string | null;
  searchUrl: string;
}

export interface ActiveEmployee {
  employee: CompetitorEmployeeData;
  lastPostAt: Date;
  posts: number;
}

function currentCompaniesOf({ currentPositions }: FoundEmployee): string[] {
  const names = currentPositions.map(({ companyName, current }) => (current ? companyName : null));
  return [...new Set(names.filter((name) => name !== null))];
}

function isLikePage(name: string, { domain, linkedinUrl }: CompanyPage): boolean {
  const labels = [...domain.split(".").slice(0, -1), ...linkedinUrl.split("/").slice(-1)].map(
    (label) => label.replaceAll("-", ""),
  );

  return (
    competitorDomain(name) === domain ||
    [textTerms(name).join(""), ...nameWords(name)].some((word) => labels.includes(word))
  );
}

/**
 * What LinkedIn calls the company: every person found works there, so most of them name it. When
 * another company is named as often, only the website or the page can tell which one it is.
 */
export function companyNameIn(people: readonly FoundEmployee[], page: CompanyPage): string | null {
  const counts = [...Map.groupBy(people.flatMap(currentCompaniesOf), (name) => name).entries()].map(
    ([name, { length }]) => ({ length, name }),
  );
  const most = Math.max(...counts.map(({ length }) => length));
  const mostNamed = counts.filter(({ length }) => length === most).map(({ name }) => name);
  const [name = null, ...others] =
    mostNamed.length > 1 ? mostNamed.filter((named) => isLikePage(named, page)) : mostNamed;

  return others.length === 0 ? name : null;
}

export function toCandidate(person: FoundEmployee, companyName: string | null): Candidate {
  const { currentPositions, firstName, lastName, linkedinUrl: searchUrl } = person;
  const hasOneCompany = currentCompaniesOf(person).length < 2;
  const titles = currentPositions
    .filter(
      (position) =>
        position.current &&
        (hasOneCompany || (companyName !== null && position.companyName === companyName)),
    )
    .map(({ title }) => cleanUntrustedField(title))
    .filter((title) => title !== null);

  return {
    name: [firstName, lastName].filter(Boolean).join(" "),
    role: titles.find((title) => seatOf(title) !== "side") ?? titles[0] ?? null,
    searchUrl,
  };
}

export function hasMainJob({ role }: Candidate): boolean {
  return seatOf(role) !== "side";
}

function worksElsewhere(headline: string | null, profileUrl: string, page: EmployerPage): boolean {
  const stated = statedEmployer(headline);

  if (stated === null || sharesName(stated, page.name)) {
    return false;
  }

  return ![stated, null].some((name) =>
    isEmployedAt({ domain: null, headline, linkedinUrl: null, name, profileUrl }, page),
  );
}

function profileOf({ author, repostedBy }: OwnPost): string | null {
  const isOwn = (repostedBy ?? null) === null && author.type !== "company";
  const profileUrl = isOwn ? canonicalProfileUrl(author.linkedinUrl ?? "") : null;

  return profileUrl !== null && isLinkedInPerson(profileUrl) ? profileUrl : null;
}

/** One of the two names may hold a middle name or a suffix more: "Jane Doe" and "Jane Doe, MBA". */
function isSamePersonName(left: string, right: string): boolean {
  const [short = [], long = []] = [left, right]
    .map((name) => textTerms(searchable(name)))
    .toSorted((first, second) => first.length - second.length);
  const isWhole = short.length > 1 || (short.length === 1 && long.length === 1);

  return isWhole && short.every((word) => long.includes(word));
}

/** A page of posts also holds reposts and posts written with others, whose names differ. */
function postsNamed(posts: readonly OwnPost[], name: string): [string, OwnPost[]] | undefined {
  const byAuthor = Map.groupBy(
    posts.filter(({ author }) => isSamePersonName(author.name, name)),
    profileOf,
  );

  return [...byAuthor]
    .flatMap(([profileUrl, own]): [string, OwnPost[]][] =>
      profileUrl === null ? [] : [[profileUrl, own]],
    )
    .toSorted(([, left], [, right]) => right.length - left.length)[0];
}

export function toActiveEmployee(
  { name, role, searchUrl }: Candidate,
  posts: readonly OwnPost[],
  page: EmployerPage,
  since: Date,
): ActiveEmployee | null {
  const [profileUrl, own] = postsNamed(posts, name) ?? ["", []];
  const recent = own
    .filter(({ postedAt }) => postedAt.timestamp >= since)
    .toSorted(
      (left, right) => right.postedAt.timestamp.getTime() - left.postedAt.timestamp.getTime(),
    );
  const [latest] = recent;

  if (latest === undefined || worksElsewhere(latest.author.info, profileUrl, page)) {
    return null;
  }

  const { author, postedAt } = latest;

  return {
    employee: {
      memberUrl: linkedInMemberUrl(author.profileId ?? ""),
      name: cleanUntrustedText(author.name, FIELD_MAX_LENGTH),
      profileUrl,
      role,
      searchUrl,
    },
    lastPostAt: postedAt.timestamp,
    posts: recent.length,
  };
}

export function mostActive(
  people: readonly ActiveEmployee[],
  limit: number,
): CompetitorEmployeeData[] {
  return people
    .toSorted(
      (left, right) =>
        right.posts - left.posts || right.lastPostAt.getTime() - left.lastPostAt.getTime(),
    )
    .slice(0, limit)
    .map(({ employee }) => employee);
}
