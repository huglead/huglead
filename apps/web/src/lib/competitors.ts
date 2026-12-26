import { productLimits } from "@huglead/shared/constants";
import type { CompanyMatchDto, ProductDto, SignalSource } from "@huglead/shared/dtos";
import {
  cleanUntrustedText,
  companyAddress,
  hostWithoutWww,
  isOnDomain,
} from "@huglead/shared/utils";
import { companyNameKey } from "./legal-forms";

export type Competitor = ProductDto["competitors"][number];

export type OwnCompany = Pick<ProductDto, "ownAccounts" | "website">;

export type CompanyPage = Pick<CompanyMatchDto, "linkedinUrl" | "name">;

export interface CompetitorLink {
  href: string;
  label: string;
  source: SignalSource;
  text: string;
}

export const NO_COMPETITOR: Competitor = {
  name: "",
  domain: null,
  linkedinUrl: null,
  logoUrl: null,
  xHandle: null,
};

export function cleanName(text: string): string {
  return cleanUntrustedText(text.replace(/\s+/g, " "), productLimits.name.MAX_LENGTH).trimEnd();
}

function decodedUnlessMalformed(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function shortPageName(linkedinUrl: string): string {
  const page = linkedinUrl.slice(linkedinUrl.lastIndexOf("/") + 1);
  return cleanName(decodedUnlessMalformed(page)) || page;
}

export function typedCompetitor(text: string): Competitor | null {
  const address = companyAddress(text);
  const name = cleanName(text);

  if (address === null) {
    return name === "" ? null : { ...NO_COMPETITOR, name };
  }

  switch (address.type) {
    case "linkedin": {
      const { linkedinUrl } = address;
      const isTooLong = linkedinUrl.length > productLimits.account.MAX_LENGTH;
      const page = shortPageName(linkedinUrl);
      return isTooLong
        ? null
        : { ...NO_COMPETITOR, linkedinUrl, name: cleanName(page.replaceAll("-", " ")) || page };
    }
    case "website": {
      const { domain } = address;
      const isBare = name.toLowerCase() === domain;
      return { ...NO_COMPETITOR, domain, name: isBare ? name : cleanName(domain) };
    }
    case "unusable":
      return null;
  }
}

function isSame(left: string | null, right: string | null): boolean {
  return left !== null && left === right;
}

function isOther(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && left !== right;
}

function isSameHandle(left: string | null, right: string | null | undefined): boolean {
  return left !== null && left.toLowerCase() === right?.toLowerCase();
}

function isOnlyNamedLike(left: Competitor, right: Competitor): boolean {
  return (
    !isOther(left.linkedinUrl, right.linkedinUrl) &&
    !isOther(left.domain, right.domain) &&
    companyNameKey(left.name) === companyNameKey(right.name)
  );
}

// Where a competitor is now, in a list that an agent may have changed since it was read.
export function competitorIndex(
  competitors: readonly Competitor[],
  competitor: Competitor,
): number {
  const { domain, linkedinUrl, name } = competitor;
  const checks: ((known: Competitor) => boolean)[] = [
    (known) => known.domain === domain && known.linkedinUrl === linkedinUrl && known.name === name,
    (known) => isSame(linkedinUrl, known.linkedinUrl),
    (known) => isSame(domain, known.domain),
    (known) => isOnlyNamedLike(competitor, known),
  ];

  return checks.map((check) => competitors.findIndex(check)).find((index) => index !== -1) ?? -1;
}

export type CompetitorField = "linkedin" | "name" | "website" | "x";

export type CompetitorProblems = Readonly<Record<CompetitorField, string | null>>;

export const NO_PROBLEMS: CompetitorProblems = {
  linkedin: null,
  name: null,
  website: null,
  x: null,
};

const OWN_COMPANY = "That's your own company.";

export function competitorProblems(
  added: Competitor,
  others: readonly Competitor[],
  own: OwnCompany | null,
): CompetitorProblems {
  const { domain, linkedinUrl, xHandle } = added;
  const ownWebsite = own?.website ?? null;
  const ownAccounts = own?.ownAccounts;
  const isOwnWebsite =
    ownWebsite !== null &&
    domain !== null &&
    isOnDomain(domain, hostWithoutWww(new URL(ownWebsite)));
  const isOwnAccount =
    isSameHandle(xHandle, ownAccounts?.companyXHandle) ||
    isSameHandle(xHandle, ownAccounts?.personalXHandle);
  const samePage = others.find((known) => isSame(linkedinUrl, known.linkedinUrl));
  const sameWebsite = others.find((known) => isSame(domain, known.domain));
  const sameAccount = others.find((known) => isSameHandle(xHandle, known.xHandle));
  const sameName =
    samePage === undefined && sameWebsite === undefined
      ? others.find((known) => isOnlyNamedLike(added, known))
      : undefined;
  const repeat = (known: Competitor | undefined) =>
    known === undefined ? null : `You already have "${known.name}".`;

  return {
    linkedin: isSame(linkedinUrl, ownAccounts?.companyLinkedinUrl ?? null)
      ? OWN_COMPANY
      : repeat(samePage),
    name: repeat(sameName),
    website: isOwnWebsite ? OWN_COMPANY : repeat(sameWebsite),
    x: isOwnAccount
      ? "That's your own X account."
      : sameAccount === undefined
        ? null
        : `That's the X account of "${sameAccount.name}".`,
  };
}

export function competitorLinks({ domain, linkedinUrl, xHandle }: Competitor): CompetitorLink[] {
  return [
    ...(domain === null
      ? []
      : [{ href: `https://${domain}`, label: "Website", source: "web", text: domain } as const]),
    ...(linkedinUrl === null
      ? []
      : [
          {
            href: linkedinUrl,
            label: "LinkedIn",
            source: "linkedin",
            text: shortPageName(linkedinUrl),
          } as const,
        ]),
    ...(xHandle === null
      ? []
      : [
          {
            href: `https://x.com/${xHandle}`,
            label: "X",
            source: "x",
            text: `@${xHandle}`,
          } as const,
        ]),
  ];
}

export function competitorKeys(competitors: readonly Competitor[]): string[] {
  const repeats = new Map<string, number>();

  return competitors.map(({ domain, name }) => {
    const company = `${domain ?? ""} ${name}`;
    const repeat = repeats.get(company) ?? 0;
    repeats.set(company, repeat + 1);
    return `${company} ${String(repeat)}`;
  });
}

export function isUnwatched(
  { domain, linkedinUrl, xHandle }: Competitor,
  own: Pick<ProductDto, "onboardingStep"> | null,
): boolean {
  const isLookedUpLater = domain !== null && own?.onboardingStep !== null;
  return linkedinUrl === null && xHandle === null && !isLookedUpLater;
}
