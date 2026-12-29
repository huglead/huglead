import type { CompetitorEmployeeData } from "@huglead/db";
import { sharesName } from "../enrichment/company-identity.js";
import { seatOf } from "../enrichment/current-job.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { canonicalProfileUrl, isLinkedInPerson, linkedInMemberUrl } from "../person.js";
import { isEmployedAt } from "../targeting/employer.js";
import { cleanUntrustedField, cleanUntrustedText, FIELD_MAX_LENGTH } from "../untrusted-text.js";
import type { OwnPost } from "./linkedin-engager.js";
import type { FoundEmployee } from "./linkedin-treg.js";

export interface EmployerPage {
  domain: string;
  linkedinUrl: string;
  name: string;
}

export interface Candidate {
  role: string | null;
  searchUrl: string;
}

export interface ActiveEmployee {
  employee: CompetitorEmployeeData;
  lastPostAt: Date;
  posts: number;
}

/** What LinkedIn calls the company: every person found works there, so most of them name it. */
export function companyNameIn(people: readonly FoundEmployee[]): string | null {
  const names = people.flatMap(({ currentPositions }) => [
    ...new Set(currentPositions.map(({ companyName }) => companyName ?? "").filter(Boolean)),
  ]);
  const [mostNamed] = [...Map.groupBy(names, (name) => name).values()].toSorted(
    (left, right) => right.length - left.length,
  );

  return mostNamed?.[0] ?? null;
}

export function toCandidate(
  { currentPositions, linkedinUrl: searchUrl }: FoundEmployee,
  companyName: string | null,
): Candidate {
  const current = currentPositions.filter((position) => position.current);
  const here = current.filter((position) => position.companyName === companyName);
  const titles = (here.length > 0 ? here : current)
    .map(({ title }) => cleanUntrustedField(title))
    .filter((title) => title !== null);

  return { role: titles.find((title) => seatOf(title) !== "side") ?? titles[0] ?? null, searchUrl };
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

/** A page of posts also holds reposts and posts written with others, so its main author owns it. */
function mainAuthorIn(posts: readonly OwnPost[]): [string, OwnPost[]] | undefined {
  const byAuthor = Map.groupBy(posts, profileOf);

  return [...byAuthor]
    .flatMap(([profileUrl, own]): [string, OwnPost[]][] =>
      profileUrl === null ? [] : [[profileUrl, own]],
    )
    .toSorted(([, left], [, right]) => right.length - left.length)[0];
}

export function toActiveEmployee(
  { role, searchUrl }: Candidate,
  posts: readonly OwnPost[],
  page: EmployerPage,
  since: Date,
): ActiveEmployee | null {
  const [profileUrl, own] = mainAuthorIn(posts) ?? ["", []];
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
