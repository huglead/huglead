import type { Company, LeadWithContext, Person } from "@huglead/db";
import { hashOf } from "../fingerprint.js";
import { hasOtherLinkedIn, shownCompanyOf, shownPersonOf, typedEmployerOf } from "../lead-facts.js";
import { searchable } from "../lead-keys.js";
import { type PersonName, personNameOf, typedNameOf } from "../person-name.js";
import {
  canonicalProfileUrl,
  isCompanyKey,
  isLinkedInPerson,
  isReadableLinkedIn,
  isRedditPerson,
  isXPerson,
} from "../person.js";
import { companyTerms } from "../targeting/company-name.js";
import { siteInBio } from "./bio.js";
import { ownDomainOf } from "./company-identity.js";
import { knownCompanyOf } from "./company.js";
import type { Employer } from "./current-job.js";
import { companyDomainOf } from "./lead-profile.js";
import { companyInBio } from "./proof.js";

export type ContactPerson = NonNullable<LeadWithContext["contactPerson"]>;

export interface FoundContact {
  from: "added_details" | "company" | "name_and_company" | "own_site";
  person: ContactPerson;
}

interface FullName {
  first: string;
  last: string;
}

export interface ContactClues {
  employer: Employer;
  linkedinUrl: string | null;
  name: FullName | null;
  xUrl: string | null;
}

interface PersonClues extends Pick<ContactClues, "employer" | "name" | "xUrl"> {
  site: string | null;
}

export interface CompanyTarget {
  domain: string;
  hash: string;
  kind: "company";
  name: string | null;
}

export interface LinkedInTarget {
  hash: string;
  isOwn: boolean;
  kind: "linkedin";
  linkedinUrl: string;
}

export interface PersonTarget {
  clues: PersonClues;
  hash: string;
  isTyped: boolean;
  kind: "person";
}

export type ContactTarget = CompanyTarget | LinkedInTarget | PersonTarget;

const SEARCH_VERSION = 2;
const NAME_PART_MAX_LENGTH = 100;
const COMPANY_NAME_MAX_LENGTH = 200;
const REDDIT_KEY = "reddit:";

function fullNameOf(names: readonly PersonName[]): FullName | null {
  for (const { first, last } of names) {
    if (
      first !== null &&
      last !== null &&
      Math.max(first.length, last.length) <= NAME_PART_MAX_LENGTH
    ) {
      return { first, last };
    }
  }

  return null;
}

function isNamedAtCompany({ employer, name }: Pick<ContactClues, "employer" | "name">): boolean {
  return name !== null && (employer.domain !== null || employer.name !== null);
}

function employerFrom(name: string | null, domain: string | null): Employer {
  return { domain, name: name !== null && name.length <= COMPANY_NAME_MAX_LENGTH ? name : null };
}

function foundEmployerOf(
  known: ReturnType<typeof knownCompanyOf>,
  lead: Pick<LeadWithContext, "topSignal">,
  company: Company | undefined,
): Employer {
  const site = company === undefined ? null : ownDomainOf(company);
  return employerFrom(
    known.name ?? company?.name ?? null,
    site ?? known.domain ?? companyDomainOf(lead),
  );
}

export function shownEmployerOf(lead: LeadWithContext, company: Company | undefined): Employer {
  const { editedCompany } = lead;
  const known = shownCompanyOf(lead);

  if (editedCompany === null || known.name !== editedCompany) {
    return foundEmployerOf(known, lead, company);
  }

  const { domain, name } = typedEmployerOf(editedCompany);
  return employerFrom(name, domain);
}

function searchHash(...clues: ReadonlyArray<string | null>): string {
  return hashOf([SEARCH_VERSION, ...clues]);
}

function linkedInHash(linkedinUrl: string): string {
  return searchHash("linkedin", linkedinUrl);
}

function cluesHash({ employer, name, site, xUrl }: PersonClues): string {
  return searchHash(
    "person",
    xUrl,
    site,
    name === null ? null : searchable(`${name.first} ${name.last}`),
    employer.domain,
    employer.name === null ? null : companyTerms(employer.name).join(" "),
  );
}

export function profileCluesOf(
  lead: LeadWithContext,
  { person, profileUrl }: { person: Person | null; profileUrl: string },
  company: Company | undefined,
): ContactClues | null {
  const isAuthor = canonicalProfileUrl(lead.personKey) === profileUrl;
  const urls = [person?.linkedinUrl, person?.xUrl, profileUrl].filter((url) => url != null);
  const clues = {
    employer: foundEmployerOf(knownCompanyOf(lead), lead, company),
    linkedinUrl: urls.find(isReadableLinkedIn) ?? urls.find(isLinkedInPerson) ?? null,
    name: fullNameOf(
      [person?.name, isAuthor ? lead.topSignal?.authorName : null].map(personNameOf),
    ),
    xUrl: urls.find(isXPerson) ?? null,
  };

  const isNamedOnX = clues.name !== null && clues.xUrl !== null;

  return clues.linkedinUrl !== null || isNamedOnX || isNamedAtCompany(clues) ? clues : null;
}

export function isFoundOnReddit({ person, personKey }: LeadWithContext): boolean {
  const profileUrl = person?.profileUrl ?? canonicalProfileUrl(personKey) ?? personKey;
  return isRedditPerson(profileUrl) || personKey.startsWith(REDDIT_KEY);
}

export function typedCluesOf({
  editedCompany,
  editedLinkedinUrl,
  editedName,
  editedXUrl,
}: LeadWithContext) {
  return { editedCompany, editedLinkedinUrl, editedName, editedXUrl };
}

function hasTypedClue(lead: LeadWithContext): boolean {
  return Object.values(typedCluesOf(lead)).some((clue) => clue !== null);
}

export function foundContactOf(lead: LeadWithContext): FoundContact | null {
  const { contactFromSite, contactPerson, person, personKey } = lead;

  if (contactPerson !== null) {
    const from = hasTypedClue(lead) ? "added_details" : "name_and_company";
    return { from: contactFromSite === null ? from : "own_site", person: contactPerson };
  }

  return person !== null && isCompanyKey(personKey)
    ? { from: "company", person: { ...person, employer: null } }
    : null;
}

export function isAddressOf(
  { linkedinUrl, profileUrl, xUrl }: Person,
  address: string | null,
): boolean {
  return address !== null && [linkedinUrl, profileUrl, xUrl].includes(address);
}

export function isCompanyOnly(lead: LeadWithContext): boolean {
  const { contactPerson, editedLinkedinUrl, editedName, editedXUrl, person, personKey } = lead;
  const known = [contactPerson, editedLinkedinUrl, editedName, editedXUrl, person];

  return isCompanyKey(personKey) && known.every((detail) => detail === null);
}

function companyTargetOf(
  lead: LeadWithContext,
  company: Company | undefined,
): ContactTarget | null {
  const { domain, name } = foundEmployerOf(knownCompanyOf(lead), lead, company);

  return domain === null
    ? null
    : { domain, hash: searchHash("company", domain), kind: "company", name };
}

function linkedInTargetOf(
  { person, personKey }: Pick<LeadWithContext, "person" | "personKey">,
  linkedinUrl: string,
): LinkedInTarget {
  return {
    hash: linkedInHash(linkedinUrl),
    isOwn:
      person === null
        ? canonicalProfileUrl(personKey) === linkedinUrl
        : isAddressOf(person, linkedinUrl),
    kind: "linkedin",
    linkedinUrl,
  };
}

function ownBioOf(
  { person, personKey, topSignal }: Pick<LeadWithContext, "person" | "personKey" | "topSignal">,
  xUrl: string | null,
): string | null {
  const isAuthor = xUrl !== null && canonicalProfileUrl(personKey) === xUrl;
  return isAuthor ? (person?.headline ?? topSignal?.authorHeadline ?? null) : null;
}

export function contactTargetOf(
  lead: LeadWithContext,
  company: Company | undefined,
): ContactTarget | null {
  const { contactPerson, editedName } = lead;

  if (isFoundOnReddit(lead)) {
    return null;
  }

  if (isCompanyOnly(lead)) {
    return companyTargetOf(lead, company);
  }

  const isOther = hasOtherLinkedIn(lead);
  const asked = isOther ? { ...lead, person: null, topSignal: null } : lead;
  const { linkedinUrl: shownUrl, xUrl } = shownPersonOf(asked);
  const linkedinUrl = [shownUrl, contactPerson?.linkedinUrl, contactPerson?.profileUrl].find(
    (url) => url != null && isReadableLinkedIn(url),
  );

  if (linkedinUrl != null) {
    return linkedInTargetOf(lead, linkedinUrl);
  }

  const names = [contactPerson?.name, asked.person?.name, asked.topSignal?.authorName];
  const name = fullNameOf(
    editedName === null ? names.map(personNameOf) : [typedNameOf(editedName)],
  );
  const known = shownEmployerOf(asked, isOther && contactPerson === null ? undefined : company);
  const bio = ownBioOf(asked, xUrl);
  const isKnown = known.domain !== null || known.name !== null;
  const clues = {
    employer: (isKnown || name === null ? null : companyInBio(bio, name)) ?? known,
    name,
    site: siteInBio(bio),
    xUrl,
  };

  return clues.site !== null || isNamedAtCompany(clues)
    ? {
        clues,
        hash: cluesHash(clues),
        isTyped: contactPerson !== null || hasTypedClue(lead),
        kind: "person",
      }
    : null;
}
