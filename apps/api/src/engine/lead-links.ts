import type { Company, LeadWithContext, Signal } from "@huglead/db";
import type { LeadCompanyDto, LeadProfileDto, LeadProfilesDto } from "@huglead/shared/dtos";
import { ownDomainOf } from "./enrichment/company-identity.js";
import { leadCompanyOf, leadTitleOf, type TitledLead } from "./lead-facts.js";
import {
  canonicalProfileUrl,
  decodedUrl,
  isCompanyKey,
  isLinkedInPerson,
  isReadableLinkedIn,
  isRedditPerson,
  isXPerson,
  linkedInMemberIdOf,
  plainHandle,
} from "./person.js";
import { cleanUntrustedField } from "./untrusted-text.js";
import { parseWebUrl } from "./web-url.js";

export const NO_PROFILES: LeadProfilesDto = { linkedin: null, reddit: null, x: null };

export function webHref(url: string | null | undefined): string | null {
  return parseWebUrl(url ?? "")?.href ?? null;
}

function profileOf(url: string | undefined, handle: string): LeadProfileDto | null {
  const href = webHref(url);

  if (url === undefined || href === null) {
    return null;
  }

  if (linkedInMemberIdOf(url) !== null) {
    return { url: href, username: null };
  }

  const username = decodedUrl(url.slice(url.lastIndexOf("/") + 1));
  // Stored addresses are in lower case; the signal has the name as its owner writes it.
  const isAuthor = handle.toLowerCase() === username.toLowerCase();

  return { url: href, username: cleanUntrustedField(isAuthor ? handle : username) };
}

type ProfiledLead = Pick<LeadWithContext, "person" | "personKey"> & {
  topSignal: Pick<Signal, "authorHandle"> | null;
};

export function profilesOf({ person, personKey, topSignal }: ProfiledLead): LeadProfilesDto {
  const handle = plainHandle(topSignal?.authorHandle ?? "");
  const known = [person?.linkedinUrl, person?.xUrl, person?.profileUrl, personKey];
  const urls = known.flatMap((url) => canonicalProfileUrl(url ?? "") ?? []);

  return {
    linkedin: profileOf(urls.find(isReadableLinkedIn) ?? urls.find(isLinkedInPerson), handle),
    reddit: profileOf(urls.find(isRedditPerson), handle),
    x: profileOf(urls.find(isXPerson), handle),
  };
}

export function companyDetailsOf(
  lead: TitledLead,
  company: Company | undefined,
): LeadCompanyDto | null {
  const isItself = isCompanyKey(lead.personKey);
  const name = leadCompanyOf(lead, company) ?? (isItself ? leadTitleOf(lead, company) : null);

  if (name === null) {
    return null;
  }

  const domain = ownDomainOf({ domain: company?.domain ?? null, name });

  return {
    name,
    logoUrl: company?.logoUrl ?? null,
    description: cleanUntrustedField(company?.description),
    website: domain === null ? null : webHref(`https://${domain}`),
    linkedinUrl: webHref(company?.linkedinUrl),
    xUrl: webHref(company?.xUrl),
    industry: cleanUntrustedField(company?.industry),
    size: cleanUntrustedField(company?.size),
    location: cleanUntrustedField(company?.location ?? company?.country),
  };
}
