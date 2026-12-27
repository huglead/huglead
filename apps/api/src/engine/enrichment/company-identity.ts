import type { Company } from "@huglead/db";
import { isProfileHost } from "@huglead/shared/utils";
import { competitorDomain, textTerms } from "../fingerprint.js";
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

/** A missing name contradicts nothing, and "OakBakery" is "Oak Bakery" in one word. */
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

function isNamedAfter(domain: string, name: string | null): boolean {
  const word = companyTerms(name ?? "").join("");
  const labels = domain.split(".").slice(0, -1);

  return labels.some((label) => label.replaceAll("-", "") === word);
}

/** A page on facebook.com is no website of its own, except for the company that runs the site. */
export function ownDomainOf({ domain, name }: Pick<Company, "domain" | "name">): string | null {
  return domain !== null && isProfileHost(domain) && !isNamedAfter(domain, name) ? null : domain;
}

/**
 * Whoever runs a website can be another company, such as a page builder. A company with a new or
 * a legal name is still known by its LinkedIn page, or by a website that carries its name.
 */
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
