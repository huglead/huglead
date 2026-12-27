import type { Company, Lead, LeadWithContext, Person } from "@huglead/db";
import type { ContactSearchState } from "@huglead/shared/dtos";
import { engineConstants } from "../constants.js";
import { isWorkedOn, shownPersonOf } from "../lead-facts.js";
import { isMonthlyCapReached } from "../monthly-cap.js";
import { type ContactTarget, contactTargetOf } from "./contact-clues.js";

const { contact, employee, requestLifetimeMs } = engineConstants.contactSearch;

function isRecent(date: Date | null, lifetimeMs: number): boolean {
  return date !== null && date.getTime() > Date.now() - lifetimeMs;
}

function isRecentCheck(checkedAt: Date | null): boolean {
  return isRecent(checkedAt, engineConstants.personRefreshMs);
}

export function isSearchingContact({
  contactRequestedAt,
}: Pick<Lead, "contactRequestedAt">): boolean {
  return isRecent(contactRequestedAt, requestLifetimeMs);
}

/** Whether the people search knew this person not long ago. */
export function isMatched({
  contactCheckedAt,
  contactMatched,
}: Pick<Person, "contactCheckedAt" | "contactMatched">): boolean {
  return contactMatched === true && isRecentCheck(contactCheckedAt);
}

export function contactCapOf({ kind }: Pick<ContactTarget, "kind">) {
  return kind === "company" ? employee : contact;
}

/** Whether the last search found the person, so another one would cost money for the same answer. */
function wasFound({
  contactPerson,
  editedLinkedinUrl,
  editedXUrl,
  person,
}: LeadWithContext): boolean {
  const isAnotherPerson = editedLinkedinUrl !== null || editedXUrl !== null;
  const searched = contactPerson ?? (isAnotherPerson ? null : person);

  return searched !== null && isMatched(searched);
}

/** The search by the person's own profile, which every lead and organization shares. */
function sharedSearchOf({ person }: LeadWithContext, target: ContactTarget): Person | null {
  const isShared = target.kind === "person" && !target.isTyped;
  return isShared && person?.contactClues === target.hash ? person : null;
}

export type EarlierSearch = LeadWithContext["contactSearches"][string];

/** The last search with the same details, while its answer is still fresh. */
export function earlierSearchOf(
  { contactSearches }: Pick<LeadWithContext, "contactSearches">,
  { hash }: Pick<ContactTarget, "hash">,
): EarlierSearch | null {
  const search = contactSearches[hash];
  return search !== undefined && isRecentCheck(new Date(search.at)) ? search : null;
}

/** Remembers one more search, and forgets those that are too old to tell anything. */
export function withSearch(
  contactSearches: LeadWithContext["contactSearches"],
  hash: string,
  personId: string | null,
): LeadWithContext["contactSearches"] {
  const recent = Object.entries(contactSearches).filter(([, { at }]) =>
    isRecentCheck(new Date(at)),
  );

  return { ...Object.fromEntries(recent), [hash]: { at: new Date().toISOString(), personId } };
}

/** Every search but one, which has to be free to ask again. */
export function withoutSearch(
  contactSearches: LeadWithContext["contactSearches"],
  hash: string,
): LeadWithContext["contactSearches"] {
  const { [hash]: _forgotten, ...others } = contactSearches;
  return others;
}

/** Whoever these searches found isn't who the lead is, so asking the same again is no use. */
export function withoutPerson(
  contactSearches: LeadWithContext["contactSearches"],
  rejectedId: string,
): LeadWithContext["contactSearches"] {
  const searches = Object.entries(contactSearches).map(([hash, { at, personId }]) => [
    hash,
    { at, personId: personId === rejectedId ? null : personId },
  ]);

  return Object.fromEntries(searches);
}

/** Whether these details gave nobody, or only somebody it isn't. Whom else they gave is free. */
function wasMissed(lead: LeadWithContext, target: ContactTarget): boolean {
  const checkedAt = sharedSearchOf(lead, target)?.contactCheckedAt ?? null;
  return earlierSearchOf(lead, target)?.personId === null || isRecentCheck(checkedAt);
}

/** Whether another lead of the same person waits for the answer right now. */
function isBeingAsked(lead: LeadWithContext, target: ContactTarget): boolean {
  const shared = sharedSearchOf(lead, target);

  return (
    shared !== null &&
    shared.contactMatched === null &&
    isRecent(shared.contactCheckedAt, requestLifetimeMs)
  );
}

/**
 * What an earlier search already answered, while asking again would only cost money for the same
 * answer. The panel, the click and the job all ask this.
 */
export function contactAnswerOf(
  lead: LeadWithContext,
  target: ContactTarget | null,
): "no_email" | "not_found" | "wrong_person" | null {
  if (wasFound(lead)) {
    return "no_email";
  }

  if (target === null || !wasMissed(lead, target)) {
    return null;
  }

  return lead.contactRejected.length === 0 ? "not_found" : "wrong_person";
}

export function needsContact(lead: LeadWithContext): boolean {
  return isWorkedOn(lead) && shownPersonOf(lead).email === null;
}

export async function contactSearchOf(
  lead: LeadWithContext,
  company: Company | undefined,
): Promise<ContactSearchState | null> {
  if (!needsContact(lead)) {
    return null;
  }

  if (isSearchingContact(lead)) {
    return "searching";
  }

  const target = contactTargetOf(lead, company);

  if (target !== null && isBeingAsked(lead, target)) {
    return "searching";
  }

  const answer = contactAnswerOf(lead, target) ?? (target === null ? "needs_details" : null);

  if (target === null || answer !== null) {
    return answer;
  }

  if (await isMonthlyCapReached(lead.organizationId, contactCapOf(target))) {
    return "limit_reached";
  }

  return lead.contactFailedAt === null ? "available" : "failed";
}
