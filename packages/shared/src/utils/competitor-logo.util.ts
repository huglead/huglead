import type { ProductCompetitor } from "@huglead/storage-values";

type LinkedCompany = Pick<ProductCompetitor, "domain" | "linkedinUrl">;

// The logo was looked up by the website, so it stays as long as that does, also when the LinkedIn
// page is corrected. Without a website, another page may be another company's.
export function keptLogo(
  { domain, linkedinUrl, logoUrl }: LinkedCompany & Pick<ProductCompetitor, "logoUrl">,
  changed: LinkedCompany,
): string | null {
  const isSameCompany =
    domain === null
      ? linkedinUrl === null || linkedinUrl === changed.linkedinUrl
      : domain === changed.domain;

  return isSameCompany ? logoUrl : null;
}
