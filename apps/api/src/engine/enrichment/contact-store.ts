import { type LeadWithContext, type Person, repositories } from "@huglead/db";
import { hashOf } from "../fingerprint.js";
import { profileHash } from "../person.js";
import { changeContact, foundLinksOf } from "./contact-change.js";
import { type ContactTarget, isAddressOf, typedCluesOf } from "./contact-clues.js";
import type { RequestedLead } from "./contact-request.js";
import { earlierSearchOf, type SearchDetails, withoutSearch, withSearch } from "./contact-state.js";

export type SearchStep = "done" | "go_on";

interface AnsweredSearch {
  address: string | null;
  hash: string;
}

function isSameSearch(lead: LeadWithContext, searched: RequestedLead): boolean {
  return (
    lead.contactRequestedAt?.getTime() === searched.contactRequestedAt.getTime() &&
    hashOf(typedCluesOf(lead)) === hashOf(typedCluesOf(searched))
  );
}

export async function currentLeadOf(searched: RequestedLead): Promise<RequestedLead | null> {
  const lead = await repositories.lead.findById(searched.id);

  return lead !== null && isSameSearch(lead, searched)
    ? { ...lead, contactRequestedAt: searched.contactRequestedAt }
    : null;
}

export async function foundEarlier(
  lead: LeadWithContext,
  target: ContactTarget,
): Promise<Person | null> {
  const personId = earlierSearchOf(lead, target)?.personId ?? null;
  return personId === null ? null : repositories.person.findById(personId);
}

export async function rememberSearch(
  { id }: LeadWithContext,
  hash: string,
  personId: string | null,
  details?: SearchDetails,
): Promise<void> {
  const lead = await repositories.lead.findById(id);

  if (lead !== null) {
    const { contactSearchedAt, contactSearches } = lead;

    await repositories.lead.updateIfContactUnchanged(
      { contactSearchedAt, id },
      { contactSearches: withSearch(contactSearches, hash, personId, details) },
    );
  }
}

export async function answerWith(
  searched: RequestedLead,
  { address, hash }: AnsweredSearch,
  contact: Person,
): Promise<boolean> {
  const lead = await repositories.lead.findById(searched.id);

  if (lead === null) {
    return false;
  }

  const { contactRejected, contactRequestedAt, contactSearches, editedLinkedinUrl, editedXUrl } =
    lead;
  const profile = profileHash(contact.profileUrl);
  const isAddedAgain = [editedLinkedinUrl, editedXUrl].some((url) => isAddressOf(contact, url));
  const isRejected = contactRejected.includes(profile) && !isAddedAgain;
  const isFree = !isRejected && isAddressOf(contact, address);
  const isShown = !isRejected && isSameSearch(lead, searched);
  const change = isShown
    ? {
        ...changeContact(lead, { ...contact, employer: null }).data,
        contactRejected: contactRejected.filter((rejected) => rejected !== profile),
      }
    : {};
  const isStored = await repositories.lead.updateIfContactUnchanged(
    { ...foundLinksOf(lead), ...typedCluesOf(lead), contactRequestedAt },
    {
      ...change,
      contactSearches: isFree
        ? withoutSearch(contactSearches, hash)
        : withSearch(contactSearches, hash, isRejected ? null : contact.id),
    },
  );

  return isShown && isStored;
}
