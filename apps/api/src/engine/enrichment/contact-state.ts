import type { Company, Lead, LeadWithContext, Person } from "@huglead/db";
import type { ContactSearchState } from "@huglead/shared/dtos";
import { engineConstants } from "../constants.js";
import { isWorkedOn, shownPersonOf } from "../lead-facts.js";
import { isMonthlyCapReached, type MonthlyCap } from "../monthly-cap.js";
import { type ContactTarget, contactTargetOf, isFoundOnReddit } from "./contact-clues.js";

const { contact, email, people, requestLifetimeMs } = engineConstants.contactSearch;

const paidSearches = {
  company: { cap: people, provider: "treg", secret: "TREG_TOKEN" },
  linkedin: { cap: email, provider: "treg", secret: "TREG_TOKEN" },
  person: { cap: contact, provider: "context_dev", secret: "CONTEXT_DEV_API_KEY" },
} as const;

function isRecent(date: Date | null, lifetimeMs: number): boolean {
  return date !== null && date.getTime() > Date.now() - lifetimeMs;
}

export function isRecentCheck(checkedAt: Date | null): boolean {
  return isRecent(checkedAt, engineConstants.personRefreshMs);
}

export function isSearchingContact({
  contactRequestedAt,
}: Pick<Lead, "contactRequestedAt">): boolean {
  return isRecent(contactRequestedAt, requestLifetimeMs);
}

export function isMatched({
  contactCheckedAt,
  contactMatched,
}: Pick<Person, "contactCheckedAt" | "contactMatched">): boolean {
  return contactMatched === true && isRecentCheck(contactCheckedAt);
}

export function paidSearchOf({ kind }: Pick<ContactTarget, "kind">) {
  return paidSearches[kind];
}

function wholeSearchCapOf(target: ContactTarget): MonthlyCap {
  const { cap } = paidSearchOf(target);

  return target.kind === "company"
    ? { ...cap, maxCostMicros: cap.maxCostMicros + email.maxCostMicros }
    : cap;
}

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

export function sharedSearchOf(
  { contactPerson, person }: LeadWithContext,
  target: ContactTarget,
): Person | null {
  if (target.kind === "linkedin") {
    return [contactPerson, person].find((known) => known?.contactClues === target.hash) ?? null;
  }

  const isShared = target.kind === "person" && !target.isTyped;
  return isShared && person?.contactClues === target.hash ? person : null;
}

export type EarlierSearch = LeadWithContext["contactSearches"][string];

export interface SearchDetails {
  nextPersonId?: string;
  searchedAt?: Date | null;
}

export function earlierSearchOf(
  { contactSearches }: Pick<LeadWithContext, "contactSearches">,
  { hash }: Pick<ContactTarget, "hash">,
): EarlierSearch | null {
  const search = contactSearches[hash];
  return search !== undefined && isRecentCheck(new Date(search.at)) ? search : null;
}

export function withSearch(
  contactSearches: LeadWithContext["contactSearches"],
  hash: string,
  personId: string | null,
  { nextPersonId, searchedAt }: SearchDetails = {},
): LeadWithContext["contactSearches"] {
  const recent = Object.entries(contactSearches).filter(([, search]) =>
    isRecentCheck(new Date(search.at)),
  );

  const at = (searchedAt ?? new Date()).toISOString();
  return { ...Object.fromEntries(recent), [hash]: { at, nextPersonId, personId } };
}

export function withoutSearch(
  contactSearches: LeadWithContext["contactSearches"],
  hash: string,
): LeadWithContext["contactSearches"] {
  const { [hash]: _forgotten, ...others } = contactSearches;
  return others;
}

export function withoutPerson(
  contactSearches: LeadWithContext["contactSearches"],
  rejectedId: string,
): LeadWithContext["contactSearches"] {
  const searches = Object.entries(contactSearches).map(([hash, { at, nextPersonId, personId }]) => {
    const next = nextPersonId === rejectedId ? undefined : nextPersonId;

    return [
      hash,
      personId === rejectedId
        ? { at, personId: next ?? null }
        : { at, nextPersonId: next, personId },
    ];
  });

  return Object.fromEntries(searches);
}

function wasMissed(lead: LeadWithContext, target: ContactTarget): boolean {
  const shared = sharedSearchOf(lead, target);
  const hasEnded = shared !== null && shared.contactMatched !== null;

  return (
    earlierSearchOf(lead, target)?.personId === null ||
    (hasEnded && isRecentCheck(shared.contactCheckedAt))
  );
}

function isBeingAsked(lead: LeadWithContext, target: ContactTarget): boolean {
  const shared = sharedSearchOf(lead, target);

  return (
    shared !== null &&
    shared.contactMatched === null &&
    isRecent(shared.contactCheckedAt, requestLifetimeMs)
  );
}

export function contactAnswerOf(
  lead: LeadWithContext,
  target: ContactTarget | null,
): "no_email" | "not_found" | "wrong_person" | null {
  if (target?.kind === "linkedin") {
    return wasMissed(lead, target) ? "no_email" : null;
  }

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

  if (isFoundOnReddit(lead)) {
    return "not_offered";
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

  if (await isMonthlyCapReached(lead.organizationId, wholeSearchCapOf(target))) {
    return "limit_reached";
  }

  return lead.contactFailedAt === null ? "available" : "failed";
}
