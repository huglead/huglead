import { type Lead, type LeadUpdate, type LeadWithContext, repositories } from "@huglead/db";
import { shownCompaniesOf, type TypedDetails } from "../lead-facts.js";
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
} from "./contact-clues.js";
import { describesPerson } from "./contact-match.js";
import { withoutPerson, withSearch } from "./contact-state.js";

export interface ContactChange {
  data: LeadUpdate;
  lead: LeadWithContext;
}

/** What has to be the same still when a change of the person behind a lead is stored. */
export function foundLinksOf({
  contactPersonId,
  id,
  personId,
  personKey,
}: LeadWithContext): Pick<LeadWithContext, "contactPersonId" | "id"> &
  Partial<Pick<LeadWithContext, "personId">> {
  return { contactPersonId, id, ...(isCompanyKey(personKey) && { personId }) };
}

/**
 * The only way to put another person behind a lead, or nobody but the one it was found with.
 * Whoever a search found before leaves nothing behind: no link, no message for them and no channel
 * that was chosen for them.
 */
export function changeContact(
  lead: LeadWithContext,
  contactPerson: ContactPerson | null,
  details: Partial<Pick<Lead, "contactFailedAt"> & TypedDetails> = {},
): ContactChange {
  const contactPersonId = contactPerson?.id ?? null;
  // Somebody found at a company is linked as if the lead had been found with them.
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

function leadsBackTo({ from, person }: FoundContact, target: ContactTarget): boolean {
  if (target.kind === "company") {
    return from === "company";
  }

  const { company, employer, linkedinUrl, name, profileUrl, xUrl } = person;

  return describesPerson(target.clues, {
    jobs: [{ companyDomain: employer?.domain ?? null, companyName: company }],
    name,
    profileUrls: [linkedinUrl, profileUrl, xUrl].filter((url) => url !== null),
  });
}

/**
 * Takes the person whom a search found off a lead, and remembers that it isn't them. A profile
 * that was typed for them goes too. Whatever else is known stays, and counts as searched when it
 * would only find them again.
 */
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
  const searches = withoutPerson(contactSearches, person.id);

  await repositories.lead.updateIfContactUnchanged(foundLinksOf(lead), {
    ...data,
    contactFailedAt: null,
    contactRejected: [...new Set([...contactRejected, profileHash(person.profileUrl)])],
    contactRequestedAt: null,
    contactSearches:
      target !== null && leadsBackTo(found, target)
        ? withSearch(searches, target.hash, null)
        : searches,
  });
  await refreshLeadKeys(id);
}
