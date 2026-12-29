import type { Company } from "@huglead/db";
import { isProfileHost } from "@huglead/shared/utils";
import { competitorDomain, textTerms } from "../fingerprint.js";
import { websiteKey } from "../preview/limit-keys.js";
import { type Brand, companyPageUrl } from "../profile/competitors.js";
import { companyTerms } from "../targeting/company-name.js";

interface SiteOwner extends Pick<Company, "linkedinUrl" | "name"> {
  domain: string;
}

const LEGAL_NAME_WORDS: ReadonlySet<string> = new Set([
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

const COMMON_NAME_WORDS: ReadonlySet<string> = new Set([
  "agency",
  "ai",
  "app",
  "apps",
  "cloud",
  "consulting",
  "data",
  "digital",
  "global",
  "hq",
  "international",
  "io",
  "lab",
  "labs",
  "media",
  "network",
  "networks",
  "online",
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
]);

function wordsWithoutLegalForm(name: string): string[] {
  return textTerms(name).filter((word) => !LEGAL_NAME_WORDS.has(word));
}

/** The words that tell one company from another: "Orbit AI" is told by "orbit", not by "ai". */
export function nameWords(name: string): string[] {
  const words = wordsWithoutLegalForm(name);
  const telling = words.filter((word) => !COMMON_NAME_WORDS.has(word));

  return telling.length > 0 ? telling : words;
}

export function sharesName(left: string | null, right: string | null): boolean {
  const [name, otherName] = [left ?? "", right ?? ""];
  const [words, others] = [nameWords(name), nameWords(otherName)];

  return (
    words.length === 0 ||
    others.length === 0 ||
    words.some((word) => others.includes(word)) ||
    words.join("") === others.join("") ||
    wordsWithoutLegalForm(name).join("") === wordsWithoutLegalForm(otherName).join("")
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
