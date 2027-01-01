import type { Person } from "@huglead/db";
import { competitorDomain, containsPhrase, textTerms } from "../fingerprint.js";
import { jobsIn, statedEmployer } from "../grading/headline-jobs.js";
import { isSameCompanyName } from "./company-name.js";
import { type Employer, statedNameOf } from "./employer.js";

type Described = Pick<Person, "headline" | "role">;

interface ExcludableFacts {
  account: Described | null;
  employer: Employer;
  person: Described | null;
}

const WEBSITE = /^(?:https?:\/\/)?([^\s/]+)\/?$/i;

function websiteIn(exclusion: string): string | null {
  return competitorDomain(WEBSITE.exec(exclusion.trim())?.[1] ?? null);
}

export function isSameExclusion(left: string, right: string): boolean {
  const website = websiteIn(left);
  const [terms, otherTerms] = [left, right].map((exclusion) => textTerms(exclusion).join(" "));

  return terms === otherTerms || (website !== null && website === websiteIn(right));
}

function isEmployedBy(headline: string, company: string): boolean {
  const website = textTerms(websiteIn(company) ?? "").join(" ");

  return jobsIn(headline).some((job) =>
    job.some((term, index) => {
      const employer = job.slice(index + 1).join(" ");
      const isAtWebsite = employer !== "" && employer === website;

      return term === "at" && (isAtWebsite || isSameCompanyName(employer, company));
    }),
  );
}

export function isExcludedText(text: string, exclusions: readonly string[]): boolean {
  const terms = textTerms(text);
  return exclusions.some((exclusion) => containsPhrase(terms, textTerms(exclusion)));
}

export function isExcludedHeadline(
  headline: string | null,
  exclusions: readonly string[],
): boolean {
  return (
    headline !== null &&
    (isExcludedText(headline, exclusions) ||
      isExcludedWebsite(statedEmployer(headline), exclusions) ||
      exclusions.some((exclusion) => isEmployedBy(headline, exclusion)))
  );
}

export function isExcludedPerson(person: Described | null, exclusions: readonly string[]): boolean {
  return (
    person !== null &&
    [person.headline, person.role].some((text) => isExcludedHeadline(text, exclusions))
  );
}

export function isExcludedCompany(name: string | null, exclusions: readonly string[]): boolean {
  const company = name ?? "";
  const terms = textTerms(company);

  return exclusions.some(
    (exclusion) =>
      containsPhrase(terms, textTerms(exclusion)) || isSameCompanyName(company, exclusion),
  );
}

export function isExcludedWebsite(website: string | null, exclusions: readonly string[]): boolean {
  const domain = competitorDomain(website);

  return domain !== null && exclusions.some((exclusion) => websiteIn(exclusion) === domain);
}

function isExcludedName(name: string | null, exclusions: readonly string[]): boolean {
  return isExcludedCompany(name, exclusions) || isExcludedWebsite(name, exclusions);
}

export function isExcludedEmployer(employer: Employer, exclusions: readonly string[]): boolean {
  return (
    isExcludedWebsite(employer.domain, exclusions) ||
    [statedNameOf(employer), employer.recordedName].some((name) => isExcludedName(name, exclusions))
  );
}

export function isExcluded(
  { account, employer, person }: ExcludableFacts,
  exclusions: readonly string[],
): boolean {
  return (
    isExcludedEmployer(employer, exclusions) ||
    [person, account].some((described) => isExcludedPerson(described, exclusions))
  );
}

export function namesEmployer(headline: string, exclusion: string): boolean {
  return isEmployedBy(headline, exclusion) || isExcludedName(statedEmployer(headline), [exclusion]);
}
