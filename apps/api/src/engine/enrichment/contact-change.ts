import { type Lead, type LeadUpdate, type LeadWithContext, repositories } from "@huglead/db";
import { shownCompaniesOf, type TypedDetails } from "../lead-facts.js";
import { draftsAfter } from "../lead-messages.js";
import { isCompanyKey, profileHash } from "../person.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import {
  type CompanyTarget,
  type ContactPerson,
  type ContactTarget,
  contactTargetOf,
  type FoundContact,
  foundContactOf,
  isAddressOf,
} from "./contact-clues.js";
import { describesPerson } from "./contact-match.js";
import { withoutPerson, withSearch } from "./contact-state.js";

export interface ContactChange {
  data: LeadUpdate;
  lead: LeadWithContext;
}

export function foundLinksOf({
  contactPersonId,
  id,
  personId,
  personKey,
}: LeadWithContext): Pick<LeadWithContext, "contactPersonId" | "id"> &
  Partial<Pick<LeadWithContext, "personId">> {
  return { contactPersonId, id, ...(isCompanyKey(personKey) && { personId }) };
}

export function changeContact(
  lead: LeadWithContext,
  contactPerson: ContactPerson | null,
  details: Partial<Pick<Lead, "contactFailedAt"> & TypedDetails> = {},
): ContactChange {
  const contactPersonId = contactPerson?.id ?? null;
  const own = isCompanyKey(lead.personKey) ? { personId: null } : {};
  const changed = {
    ...lead,
    ...details,
    ...own,
    contactPerson,
    contactPersonId,
    person: isCompanyKey(lead.personKey) ? null : lead.person,
  };

  return {
    data: { ...details, ...own, ...draftsAfter(lead, changed), contactPersonId },
    lead: changed,
  };
}

function leadsBackTo(
  { person }: FoundContact,
  target: Exclude<ContactTarget, CompanyTarget>,
): boolean {
  if (target.kind === "linkedin") {
    return isAddressOf(person, target.linkedinUrl);
  }

  const { company, employer, linkedinUrl, name, profileUrl, xUrl } = person;

  return describesPerson(target.clues, {
    jobs: [{ companyDomain: employer?.domain ?? null, companyName: company }],
    name,
    profileUrls: [linkedinUrl, profileUrl, xUrl].filter((url) => url !== null),
  });
}

function searchesWithout(
  found: FoundContact,
  target: ContactTarget | null,
  contactSearches: LeadWithContext["contactSearches"],
): LeadWithContext["contactSearches"] {
  const searches = withoutPerson(contactSearches, found.person.id);

  return target === null || target.kind === "company" || !leadsBackTo(found, target)
    ? searches
    : withSearch(searches, target.hash, null);
}

export async function rejectContact(lead: LeadWithContext): Promise<void> {
  const found = foundContactOf(lead);

  if (found === null) {
    return;
  }

  const { from, person } = found;
  const { contactRejected, contactSearches, editedLinkedinUrl, editedXUrl, id } = lead;
  const isTheirProfile = from !== "company" || isAddressOf(person, editedLinkedinUrl);
  const { data, lead: changed } = changeContact(lead, null, {
    editedLinkedinUrl: isTheirProfile ? null : editedLinkedinUrl,
    editedXUrl: isAddressOf(person, editedXUrl) ? null : editedXUrl,
  });
  const companies = await shownCompaniesOf([changed]);
  const target = contactTargetOf(changed, companies.get(id));

  await repositories.lead.updateIfContactUnchanged(foundLinksOf(lead), {
    ...data,
    contactFailedAt: null,
    contactRejected: [...new Set([...contactRejected, profileHash(person.profileUrl)])],
    contactRequestedAt: null,
    contactSearches: searchesWithout(found, target, contactSearches),
  });
  await refreshLeadKeys(id);
}
