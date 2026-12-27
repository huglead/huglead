import type { Company, LeadWithContext, Person } from "@huglead/db";
import { hashOf } from "../fingerprint.js";
import { hasOtherLinkedIn, shownCompanyOf, shownPersonOf, typedEmployerOf } from "../lead-facts.js";
import { searchable } from "../lead-keys.js";
import { type PersonName, personNameOf, typedNameOf } from "../person-name.js";
import {
  canonicalProfileUrl,
  isCompanyKey,
  isLinkedInPerson,
  isPersonProfile,
  isReadableLinkedIn,
  isRedditPerson,
  isXPerson,
} from "../person.js";
import { companyTerms } from "../targeting/company-name.js";
import { ownDomainOf } from "./company-identity.js";
import { knownCompanyOf } from "./company.js";
import type { Employer } from "./current-job.js";
import { companyDomainOf } from "./lead-profile.js";

export type ContactPerson = NonNullable<LeadWithContext["contactPerson"]>;

export interface FoundContact {
  /** What the search looked for. */
  from: "added_details" | "company" | "name_and_company";
  person: ContactPerson;
}

interface FullName {
  first: string;
  last: string;
}

/** What is sent to the people search. A Reddit address is refused there, so there is none. */
export interface ContactClues {
  employer: Employer;
  linkedinUrl: string | null;
  name: FullName | null;
  xUrl: string | null;
}

export type ContactTarget =
  | { domain: string; hash: string; kind: "company" }
  | {
      clues: ContactClues;
      hash: string;
      /** Whether this organization says who the person is, by typing or by a search from that. */
      isTyped: boolean;
      kind: "person";
      /** Where the lead was found, when that says who the person is. */
      ownProfileUrl: string | null;
    };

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

function enoughClues(clues: ContactClues): ContactClues | null {
  const { employer, linkedinUrl, name, xUrl } = clues;
  const isNamedSomewhere = xUrl !== null || employer.domain !== null || employer.name !== null;

  return linkedinUrl !== null || (name !== null && isNamedSomewhere) ? clues : null;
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

export function cluesHash({ employer, linkedinUrl, name, xUrl }: ContactClues): string {
  return hashOf([
    linkedinUrl,
    xUrl,
    name === null ? null : searchable(`${name.first} ${name.last}`),
    employer.domain,
    employer.name === null ? null : companyTerms(employer.name).join(" "),
  ]);
}

/** The clues about one profile, for the lookup before payment. */
export function profileCluesOf(
  lead: LeadWithContext,
  { person, profileUrl }: { person: Person | null; profileUrl: string },
  company: Company | undefined,
): ContactClues | null {
  const isAuthor = canonicalProfileUrl(lead.personKey) === profileUrl;
  const urls = [person?.linkedinUrl, person?.xUrl, profileUrl].filter((url) => url != null);

  return enoughClues({
    employer: foundEmployerOf(knownCompanyOf(lead), lead, company),
    linkedinUrl: urls.find(isReadableLinkedIn) ?? urls.find(isLinkedInPerson) ?? null,
    name: fullNameOf(
      [person?.name, isAuthor ? lead.topSignal?.authorName : null].map(personNameOf),
    ),
    xUrl: urls.find(isXPerson) ?? null,
  });
}

function isFoundOnReddit({ person, personKey }: LeadWithContext): boolean {
  const profileUrl = person?.profileUrl ?? canonicalProfileUrl(personKey) ?? personKey;
  return isRedditPerson(profileUrl) || personKey.startsWith(REDDIT_KEY);
}

/** What a member typed about who the person is, which decides whom a search can find. */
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

/** Who a search put behind a lead. The person a lead was found with is not one of them. */
export function foundContactOf(lead: LeadWithContext): FoundContact | null {
  const { contactPerson, person, personKey } = lead;

  if (contactPerson !== null) {
    return {
      from: hasTypedClue(lead) ? "added_details" : "name_and_company",
      person: contactPerson,
    };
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

/** Whether a lead is a company of which nobody is known yet. */
export function isCompanyOnly(lead: LeadWithContext): boolean {
  const { contactPerson, editedLinkedinUrl, editedName, editedXUrl, person, personKey } = lead;
  const known = [contactPerson, editedLinkedinUrl, editedName, editedXUrl, person];

  return isCompanyKey(personKey) && known.every((detail) => detail === null);
}

function companyTargetOf(
  lead: LeadWithContext,
  company: Company | undefined,
): ContactTarget | null {
  const { domain } = foundEmployerOf(knownCompanyOf(lead), lead, company);
  return domain === null ? null : { domain, hash: hashOf(["company", domain]), kind: "company" };
}

/** Who a contact search looks for with what is known now, or null while that is too little. */
export function contactTargetOf(
  lead: LeadWithContext,
  company: Company | undefined,
): ContactTarget | null {
  const { contactPerson, editedCompany, editedName, person, personKey } = lead;

  if (isCompanyOnly(lead)) {
    return companyTargetOf(lead, company);
  }

  // A person who was found from typed details is still this organization's claim once those
  // details are gone, so what they lead to never reaches the person everyone shares.
  const isTyped = contactPerson !== null || hasTypedClue(lead);

  if (!isTyped && isFoundOnReddit(lead)) {
    return null;
  }

  // What is known about the person a lead was found with would only mislead a search for another.
  const isOther = hasOtherLinkedIn(lead);
  const asked = isOther ? { ...lead, person: null, topSignal: null } : lead;
  const { linkedinUrl, xUrl } = shownPersonOf(asked);
  const known = shownCompanyOf(asked);
  const typedEmployer =
    editedCompany !== null && known.name === editedCompany ? typedEmployerOf(editedCompany) : null;
  const names = [contactPerson?.name, asked.person?.name, asked.topSignal?.authorName];
  const ownProfileUrl = person?.profileUrl ?? canonicalProfileUrl(personKey);
  const clues = enoughClues({
    employer:
      typedEmployer === null
        ? foundEmployerOf(known, asked, isOther && contactPerson === null ? undefined : company)
        : employerFrom(typedEmployer.name, typedEmployer.domain),
    linkedinUrl,
    name: fullNameOf(editedName === null ? names.map(personNameOf) : [typedNameOf(editedName)]),
    xUrl,
  });

  return clues === null
    ? null
    : {
        clues,
        hash: cluesHash(clues),
        isTyped,
        kind: "person",
        ownProfileUrl:
          ownProfileUrl !== null && isPersonProfile(ownProfileUrl) ? ownProfileUrl : null,
      };
}
