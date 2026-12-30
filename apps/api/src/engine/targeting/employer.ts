import { type CampaignProduct, type Company, repositories } from "@huglead/db";
import { isOnDomain } from "@huglead/shared/utils";
import { ownDomainOf, sharesName } from "../enrichment/company-identity.js";
import { competitorDomain } from "../fingerprint.js";
import { onlyEmployerIn } from "../grading/headline-jobs.js";
import { canonicalProfileUrl, xProfileUrl } from "../person.js";
import { companyPageUrl } from "../profile/competitors.js";
import { isSameCompanyName } from "./company-name.js";

type Competitor = CampaignProduct["competitors"][number] & LinkedInNamed;
type KnownCompany = LinkedInNamed & Pick<Competitor, "domain" | "linkedinUrl" | "name">;
type Address = Pick<Company, "domain" | "linkedinUrl" | "name">;
type OwnCompany = Pick<CampaignProduct, "name" | "ownAccounts" | "url">;

interface LinkedInNamed {
  /** What people who work there name as their employer on LinkedIn, when it is known. */
  linkedinName?: string;
}

/**
 * Where a lead works now, and the profile it was found under. The headline counts only without a
 * name, and only when it says nothing but one job: anything more is for the grader and the lookup.
 */
export interface Employer {
  domain: string | null;
  /** A company with the employer's name, which only tells it from a competitor that has it too. */
  guess: Address | null;
  headline: string | null;
  linkedinUrl: string | null;
  name: string | null;
  profileUrl: string;
}

const NUMBERED_PAGE = /\/\d+$/;

function haveSamePage(employer: Address, company: KnownCompany): boolean | null {
  const page = companyPageUrl(employer.linkedinUrl);
  const other = companyPageUrl(company.linkedinUrl);

  if (page === null || other === null) {
    return null;
  }

  // LinkedIn serves one page under its number and its name, so those two cannot be compared.
  return page !== other && NUMBERED_PAGE.test(page) !== NUMBERED_PAGE.test(other)
    ? null
    : page === other;
}

function websiteOf({ domain, name }: Pick<Employer, "domain" | "name">): string | null {
  return ownDomainOf({ domain: competitorDomain(domain), name });
}

function haveSameWebsite(employer: Address, company: KnownCompany): boolean | null {
  const website = websiteOf(employer);
  const other = websiteOf(company);

  if (website === null || other === null) {
    return null;
  }

  // A website builder hosts its customers on its own domain, so a subdomain needs the name too.
  return (
    isOnDomain(other, website) ||
    (isOnDomain(website, other) && sharesName(employer.name, company.name))
  );
}

function isNamed(stated: string, company: KnownCompany): boolean {
  const website = competitorDomain(stated);

  return (
    [company.name, company.linkedinName ?? ""].some((name) => isSameCompanyName(stated, name)) ||
    (website !== null && website === websiteOf(company))
  );
}

/** Adds what LinkedIn calls each competitor, which its watched page has shown. */
export async function withLinkedInNames<
  T extends Pick<CampaignProduct, "campaignId" | "competitors">,
>(product: T): Promise<T> {
  const names = await repositories.signalQuery.listEmployerNames(product.campaignId);
  const competitors = product.competitors.map((competitor) => ({
    ...competitor,
    linkedinName: names.get(competitor.linkedinUrl ?? ""),
  }));

  return { ...product, competitors };
}

function haveSameAddress(employer: Address, company: KnownCompany): boolean | null {
  const answers = [haveSamePage(employer, company), haveSameWebsite(employer, company)];
  const isSame = answers.includes(true);

  return isSame || answers.includes(false) ? isSame : null;
}

/** The employer's name, when it is certain and not of a past job. */
export function statedNameOf({ headline, name }: Pick<Employer, "headline" | "name">) {
  return name ?? onlyEmployerIn(headline);
}

export function isEmployedAt(employer: Employer, company: KnownCompany): boolean {
  const { guess } = employer;
  const stated = statedNameOf(employer);
  const isNamesake = guess !== null && haveSameAddress(guess, company) === false;

  return (
    haveSameAddress(employer, company) ??
    (stated !== null && !isNamesake && isNamed(stated, company))
  );
}

export function isCompetitorEmployee(
  employer: Employer,
  competitors: readonly Competitor[],
): boolean {
  const profileUrl = canonicalProfileUrl(employer.profileUrl);

  return competitors.some(
    (competitor) =>
      (profileUrl !== null && profileUrl === xProfileUrl(competitor.xHandle)) ||
      isEmployedAt(employer, competitor),
  );
}

export function isOwnEmployee(employer: Employer, { name, ownAccounts, url }: OwnCompany): boolean {
  return isEmployedAt(employer, {
    domain: url,
    linkedinUrl: ownAccounts.companyLinkedinUrl,
    name,
  });
}

export function isRuledOut(
  employer: Employer,
  product: OwnCompany & Pick<CampaignProduct, "competitors">,
): boolean {
  return isOwnEmployee(employer, product) || isCompetitorEmployee(employer, product.competitors);
}
