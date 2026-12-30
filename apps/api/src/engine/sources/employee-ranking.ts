import type { CompetitorEmployeeData } from "@huglead/db";
import { sharesName, tellingWords } from "../enrichment/company-identity.js";
import { seatOf } from "../enrichment/current-job.js";
import { competitorDomain, textTerms } from "../fingerprint.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { searchable } from "../lead-keys.js";
import { canonicalProfileUrl, isLinkedInPerson, linkedInMemberUrl } from "../person.js";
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
  found: number;
  posts: OwnPost[];
  recent: number;
}

type Verdict = "active" | "no_own_posts" | "no_recent_posts" | "works_elsewhere";

const MIN_PART_LENGTH = 3;

function currentCompaniesOf({ currentPositions }: FoundEmployee): string[] {
  const names = currentPositions.map(({ companyName, current }) => (current ? companyName : null));
  return [...new Set(names.filter((name) => name !== null))];
}

function labelsOf({ domain, linkedinUrl }: CompanyPage): string[] {
  return [...domain.split(".").slice(0, -1), ...linkedinUrl.split("/").slice(-1)].map((label) =>
    label.replaceAll("-", ""),
  );
}

function isLikePage(name: string, page: CompanyPage): boolean {
  const labels = labelsOf(page);

  return (
    competitorDomain(name) === page.domain ||
    [textTerms(name).join(""), ...tellingWords(name)].some((word) => labels.includes(word))
  );
}

function isPartOfPage(name: string, page: CompanyPage): boolean {
  const word = tellingWords(name).join("");
  return word.length >= MIN_PART_LENGTH && labelsOf(page).some((label) => label.includes(word));
}

function namesLike(names: readonly string[], page: CompanyPage): string[] {
  const exact = names.filter((name) => isLikePage(name, page));
  return exact.length > 0 ? exact : names.filter((name) => isPartOfPage(name, page));
}

export function companyNameIn(people: readonly FoundEmployee[], page: CompanyPage): string | null {
  const counts = [...Map.groupBy(people.flatMap(currentCompaniesOf), (name) => name).entries()].map(
    ([name, { length }]) => ({ length, name }),
  );
  const most = Math.max(...counts.map(({ length }) => length));
  const mostNamed = counts.filter(({ length }) => length === most).map(({ name }) => name);
  const [name = null, ...others] = mostNamed.length > 1 ? namesLike(mostNamed, page) : mostNamed;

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

function profileOf({ author, repostedBy }: OwnPost): string | null {
  const isOwn = (repostedBy ?? null) === null && author.type !== "company";
  const profileUrl = isOwn ? canonicalProfileUrl(author.linkedinUrl ?? "") : null;

  return profileUrl !== null && isLinkedInPerson(profileUrl) ? profileUrl : null;
}

export function memberUrlOf({ author }: OwnPost): string | null {
  return linkedInMemberUrl(author.profileId ?? "");
}

function isSamePersonName(left: string, right: string): boolean {
  const [short = [], long = []] = [left, right]
    .map((name) => textTerms(searchable(name)))
    .toSorted((first, second) => first.length - second.length);
  const isWhole = short.length > 1 || (short.length === 1 && long.length === 1);

  return isWhole && short.every((word) => long.includes(word));
}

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

function toEmployee(
  employee: CompetitorEmployeeData,
  { found, own, since }: { found: number; own: readonly OwnPost[]; since: Date },
): ActiveEmployee {
  const posts = own.toSorted(
    (left, right) => right.postedAt.timestamp.getTime() - left.postedAt.timestamp.getTime(),
  );
  const recent = posts.filter(({ postedAt }) => postedAt.timestamp >= since).length;

  return { employee, found, posts, recent };
}

export function worksElsewhere(
  { posts: [latest] }: ActiveEmployee,
  { domain, name }: EmployerPage,
): boolean {
  const stated = statedEmployer(latest?.author.info ?? null);

  return stated !== null && !sharesName(stated, name) && competitorDomain(stated) !== domain;
}

export function toActiveEmployee(
  { name, role, searchUrl }: Candidate,
  posts: readonly OwnPost[],
  since: Date,
): ActiveEmployee | null {
  const [profileUrl, own] = postsNamed(posts, name) ?? ["", []];
  const [post] = own;

  if (post === undefined) {
    return null;
  }

  return toEmployee(
    {
      memberUrl: memberUrlOf(post),
      name: cleanUntrustedText(post.author.name, FIELD_MAX_LENGTH),
      profileUrl,
      role,
      searchUrl,
    },
    { found: posts.length, own, since },
  );
}

export function verdictOn(person: ActiveEmployee | null, page: EmployerPage): Verdict {
  if (person === null) {
    return "no_own_posts";
  }

  if (person.recent === 0) {
    return "no_recent_posts";
  }

  return worksElsewhere(person, page) ? "works_elsewhere" : "active";
}

export function toListedEmployee(
  employee: CompetitorEmployeeData,
  posts: readonly OwnPost[],
  since: Date,
): ActiveEmployee {
  const own = posts.filter((post) => {
    const profileUrl = profileOf(post);
    const memberUrl = memberUrlOf(post);

    return (
      profileUrl !== null &&
      (profileUrl === employee.profileUrl ||
        (memberUrl !== null && memberUrl === employee.memberUrl))
    );
  });

  return toEmployee(employee, { found: posts.length, own, since });
}

function lastPostAt({ posts: [latest] }: ActiveEmployee): number {
  return latest?.postedAt.timestamp.getTime() ?? 0;
}

export function mostActiveFirst(people: readonly ActiveEmployee[]): ActiveEmployee[] {
  return people.toSorted(
    (left, right) => right.recent - left.recent || lastPostAt(right) - lastPostAt(left),
  );
}
