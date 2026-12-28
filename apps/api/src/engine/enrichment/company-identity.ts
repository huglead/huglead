import type { Company } from "@huglead/db";
import { isProfileHost } from "@huglead/shared/utils";
import { competitorDomain, textTerms } from "../fingerprint.js";
import { websiteKey } from "../preview/limit-keys.js";
import { type Brand, companyPageUrl } from "../profile/competitors.js";
import { companyTerms } from "../targeting/company-name.js";

interface SiteOwner extends Pick<Company, "linkedinUrl" | "name"> {
  domain: string;
}

const GENERIC_NAME_WORDS: ReadonlySet<string> = new Set([
  "and",
  "co",
  "company",
  "corp",
  "corporation",
  "gmbh",
  "group",
  "inc",
  "limited",
  "llc",
  "ltd",
  "of",
  "the",
]);

function nameWords(name: string): string[] {
  return textTerms(name).filter((word) => !GENERIC_NAME_WORDS.has(word));
}

export function sharesName(left: string | null, right: string | null): boolean {
  const words = nameWords(left ?? "");
  const others = nameWords(right ?? "");

  return (
    words.length === 0 ||
    others.length === 0 ||
    words.some((word) => others.includes(word)) ||
    words.join("") === others.join("")
  );
}

export function siteOf(domain: string): string {
  return websiteKey(`https://${domain}`) ?? domain;
}

export function isNamedAfter(domain: string, name: string | null): boolean {
  const word = companyTerms(name ?? "").join("");
  const labels = domain.split(".").slice(0, -1);

  return labels.some((label) => label.replaceAll("-", "") === word);
}

export function ownDomainOf({ domain, name }: Pick<Company, "domain" | "name">): string | null {
  return domain !== null && isProfileHost(domain) && !isNamedAfter(domain, name) ? null : domain;
}

export function isBrandOfCompany(
  { domain, linkedinUrl, name }: SiteOwner,
  brand: Pick<Brand, "domain" | "name" | "socials">,
): boolean {
  const page = companyPageUrl(brand.socials?.linkedin);
  const isAboutSite = competitorDomain(brand.domain ?? domain) === domain;

  return (
    (page !== null && page === linkedinUrl) ||
    (isAboutSite && isNamedAfter(domain, name)) ||
    sharesName(brand.name ?? null, name)
  );
}
