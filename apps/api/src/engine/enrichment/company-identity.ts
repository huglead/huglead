import type { Company } from "@huglead/db";
import { isProfileHost } from "@huglead/shared/utils";
import { competitorDomain, textTerms } from "../fingerprint.js";
import { websiteKey } from "../preview/limit-keys.js";
import { type Brand, companyPageUrl } from "../profile/competitors.js";
import { companyTerms, isSameCompanyName } from "../targeting/company-name.js";

interface SiteOwner extends Pick<Company, "linkedinUrl" | "name"> {
  domain: string;
}

const GENERIC_NAME_WORDS: ReadonlySet<string> = new Set([
  "agency",
  "ai",
  "and",
  "app",
  "apps",
  "bank",
  "capital",
  "cloud",
  "co",
  "company",
  "consulting",
  "corp",
  "corporation",
  "data",
  "digital",
  "finance",
  "financial",
  "global",
  "gmbh",
  "group",
  "health",
  "healthcare",
  "holding",
  "holdings",
  "hq",
  "inc",
  "insurance",
  "international",
  "io",
  "lab",
  "labs",
  "limited",
  "llc",
  "ltd",
  "marketing",
  "media",
  "medical",
  "network",
  "networks",
  "of",
  "online",
  "partners",
  "platform",
  "service",
  "services",
  "software",
  "solutions",
  "studio",
  "studios",
  "systems",
  "tech",
  "technologies",
  "technology",
  "the",
  "ventures",
]);

/** The words that tell one company from another: "Orbit AI" is told by "orbit", not by "ai". */
export function tellingWords(name: string): string[] {
  return textTerms(name).filter((word) => !GENERIC_NAME_WORDS.has(word));
}

/**
 * Whether two names can be one company's, as "Orbit Labs" and "Orbit GmbH" can. An unknown name can
 * be anybody's. Something else must confirm it: by its name alone, only the same name will do.
 */
export function sharesName(left: string | null, right: string | null): boolean {
  const [name, other] = [left ?? "", right ?? ""];
  const [short = [], long = []] = [name, other]
    .map(tellingWords)
    .toSorted((first, second) => first.length - second.length);

  return (
    [name, other].some((unknown) => textTerms(unknown).length === 0) ||
    isSameCompanyName(name, other) ||
    (short.length > 0 &&
      (short.every((word) => long.includes(word)) || short.join("") === long.join("")))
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
