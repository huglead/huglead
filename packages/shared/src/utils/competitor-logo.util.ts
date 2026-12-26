import type { ProductCompetitor } from "@huglead/storage-values";

type LinkedCompany = Pick<ProductCompetitor, "domain" | "linkedinUrl">;

// Another website or LinkedIn page may be another company's, and so would be the logo.
export function keptLogo(
  { domain, linkedinUrl, logoUrl }: LinkedCompany & Pick<ProductCompetitor, "logoUrl">,
  changed: LinkedCompany,
): string | null {
  const isKept = (link: string | null, next: string | null) => link === null || link === next;

  return isKept(domain, changed.domain) && isKept(linkedinUrl, changed.linkedinUrl)
    ? logoUrl
    : null;
}
