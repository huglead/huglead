import { type Company, MessageChannel, type Signal } from "@huglead/db";
import type { LeadCompanyDto, LeadProfileDto, LeadProfilesDto } from "@huglead/shared/dtos";
import { ownDomainOf } from "./enrichment/company-identity.js";
import {
  type ContactLead,
  leadCompanyOf,
  leadTitleOf,
  shownPersonOf,
  type TitledLead,
} from "./lead-facts.js";
import type { ChannelMessage } from "./lead-messages.js";
import {
  canonicalProfileUrl,
  decodedUrl,
  isCompanyKey,
  isRedditPerson,
  linkedInMemberIdOf,
  plainHandle,
} from "./person.js";
import { cleanUntrustedDescription, cleanUntrustedField } from "./untrusted-text.js";
import { parseWebUrl } from "./web-url.js";

export const NO_PROFILES: LeadProfilesDto = { linkedin: null, reddit: null, x: null };

export function webHref(url: string | null | undefined): string | null {
  return parseWebUrl(url ?? "")?.href ?? null;
}

export function shownAddressOf({
  channel,
  sendTo,
}: Pick<ChannelMessage, "channel" | "sendTo">): string | null {
  return channel === MessageChannel.email ? sendTo : webHref(sendTo);
}

function profileOf(url: string | null | undefined, handle: string): LeadProfileDto | null {
  const href = webHref(url);

  if (url == null || href === null) {
    return null;
  }

  if (linkedInMemberIdOf(url) !== null) {
    return { url: href, username: null };
  }

  const username = decodedUrl(url.slice(url.lastIndexOf("/") + 1));
  const isAuthor = handle.toLowerCase() === username.toLowerCase();

  return { url: href, username: cleanUntrustedField(isAuthor ? handle : username) };
}

interface ProfiledLead extends ContactLead {
  topSignal: Pick<Signal, "authorHandle"> | null;
}

export function profilesOf(lead: ProfiledLead): LeadProfilesDto {
  const { person, personKey, topSignal } = lead;
  const { linkedinUrl, xUrl } = shownPersonOf(lead);
  const handle = plainHandle(topSignal?.authorHandle ?? "");
  const found = [person?.profileUrl, personKey].map((url) => canonicalProfileUrl(url ?? ""));

  return {
    linkedin: profileOf(linkedinUrl, handle),
    reddit: profileOf(
      found.find((url) => url !== null && isRedditPerson(url)),
      handle,
    ),
    x: profileOf(xUrl, handle),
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
    description: cleanUntrustedDescription(company?.description),
    website: domain === null ? null : webHref(`https://${domain}`),
    linkedinUrl: webHref(company?.linkedinUrl),
    xUrl: webHref(company?.xUrl),
    industry: cleanUntrustedField(company?.industry),
    size: cleanUntrustedField(company?.size),
    location: cleanUntrustedField(company?.location ?? company?.country),
  };
}
