import type { Person } from "@huglead/db";
import { competitorDomain, containsPhrase, textTerms } from "../fingerprint.js";
import { jobsIn } from "../grading/headline-jobs.js";
import { isSameCompanyName } from "./company-name.js";

const WEBSITE = /^(?:https?:\/\/)?([^\s/]+)\/?$/i;

function isEmployedBy(headline: string, company: string): boolean {
  return jobsIn(headline).some((job) =>
    job.some(
      (term, index) => term === "at" && isSameCompanyName(job.slice(index + 1).join(" "), company),
    ),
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
      exclusions.some((exclusion) => isEmployedBy(headline, exclusion)))
  );
}

export function isExcludedPerson(
  person: Pick<Person, "headline" | "role"> | null,
  exclusions: readonly string[],
): boolean {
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

  return (
    domain !== null &&
    exclusions.some(
      (exclusion) => competitorDomain(WEBSITE.exec(exclusion.trim())?.[1] ?? null) === domain,
    )
  );
}
