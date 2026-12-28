import { type Lead, type LeadUpdate, type LeadWithContext, repositories } from "@huglead/db";
import { shownCompaniesOf, shownPersonOf, type TypedDetails } from "../lead-facts.js";
import { draftsAfter } from "../lead-messages.js";
import { isCompanyKey, profileHash } from "../person.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import {
  type ContactPerson,
  type ContactTarget,
  contactTargetOf,
  type FoundContact,
  foundContactOf,
  isAddressOf,
  isFoundOnReddit,
} from "./contact-clues.js";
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

export function siteAfter(
  before: LeadWithContext,
  after: LeadWithContext,
): Partial<Pick<Lead, "siteEmail" | "siteUrl">> {
  // On X the site belongs to the shown account. On Reddit the user named it, whoever is added by hand.
  const isSameOwner = isFoundOnReddit(before)
    ? before.contactFromSite === null || before.contactPersonId === after.contactPersonId
    : shownPersonOf(before).xUrl === shownPersonOf(after).xUrl;

  return isSameOwner ? {} : { siteEmail: null, siteUrl: null };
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
    data: {
      ...details,
      ...own,
      ...draftsAfter(lead, changed),
      ...siteAfter(lead, changed),
      contactFromSite: null,
      contactPersonId,
    },
    lead: changed,
  };
}

function searchesWithout(
  { person }: FoundContact,
  target: ContactTarget | null,
  contactSearches: LeadWithContext["contactSearches"],
): LeadWithContext["contactSearches"] {
  const searches = withoutPerson(contactSearches, person.id);
  const leadsBack = target?.kind === "linkedin" && isAddressOf(person, target.linkedinUrl);

  return leadsBack ? withSearch(searches, target.hash, null) : searches;
}

export async function rejectContact(lead: LeadWithContext): Promise<void> {
  const found = foundContactOf(lead);

  if (found === null) {
    return;
  }

  const { from, person } = found;
  const { contactRejected, contactSearches, editedLinkedinUrl, editedXUrl, id } = lead;
  const isFoundByClues = from === "added_details" || from === "name_and_company";
  const isTheirProfile = isFoundByClues || isAddressOf(person, editedLinkedinUrl);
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
