import { type LeadWithContext, type Person, repositories } from "@huglead/db";
import { randomUUID } from "node:crypto";
import { reportError } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { hashOf } from "../fingerprint.js";
import { isMissingKey } from "../missing-key.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import {
  deleteIfRemoved,
  isLinkedInPerson,
  isReadableLinkedIn,
  isXPerson,
  profileHash,
  removedProfilesOf,
  removePerson,
} from "../person.js";
import { copyPhoto } from "../pictures.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { changeContact, foundLinksOf } from "./contact-change.js";
import {
  type ContactClues,
  type ContactTarget,
  isAddressOf,
  typedCluesOf,
} from "./contact-clues.js";
import { isMatchedByAddress } from "./contact-match.js";
import { endContactRequest } from "./contact-request.js";
import {
  contactCapOf,
  earlierSearchOf,
  isMatched,
  withoutSearch,
  withSearch,
} from "./contact-state.js";
import { findEmployee } from "./find-employee.js";
import { addressesOf, employerIdOf, ensurePerson, linkPerson } from "./lead-person.js";
import { type FoundPerson, lookUpPerson } from "./people.js";

type PersonTarget = Extract<ContactTarget, { kind: "person" }>;
type CompanyTarget = Extract<ContactTarget, { kind: "company" }>;

/** The mark says that money may have been spent, so it is set before the call. */
interface Mark {
  /** Says that no other answer is on its way. */
  end?: () => Promise<void>;
  set: () => Promise<boolean>;
  undo: () => Promise<unknown>;
}

/** Whether asking again can help. An answer that was paid for and can't be read stays unreadable. */
function isUnanswered(err: unknown): boolean {
  return isMissingKey(err) || (err instanceof VendorError && (err.isCostUnknown || err.isFree));
}

async function askOnce<T>(
  lead: LeadWithContext,
  target: ContactTarget,
  mark: Mark,
  ask: (recordUsage: RecordUsage) => Promise<T>,
): Promise<T | null> {
  const id = `lead-contact:${randomUUID()}`;
  const isReserved = await reserveMonthly({
    ...contactCapOf(target),
    id,
    leadId: lead.id,
    productId: lead.productId,
    provider: "context_dev",
  });

  if (!isReserved) {
    return null;
  }

  return settledRead(id, "lead_contact_cost", async (recordUsage) => {
    if (!(await mark.set())) {
      return null;
    }

    try {
      const answer = await ask(recordUsage);
      await mark.end?.();
      return answer;
    } catch (err) {
      if (isUnanswered(err)) {
        // The request ends first, so that only another click can pay for another try.
        await endContactRequest(lead, "failed");
        await mark.undo();
      } else {
        await mark.end?.();
      }

      throw err;
    }
  });
}

function markOnLead(
  { contactRequestedAt, contactSearchedAt, contactSearches, id }: LeadWithContext,
  hash: string,
): Mark {
  const now = new Date();

  return {
    set: async () =>
      repositories.lead.updateIfContactUnchanged(
        { contactRequestedAt, contactSearchedAt, id },
        { contactSearchedAt: now, contactSearches: withSearch(contactSearches, hash, null) },
      ),
    undo: async () => {
      // What was remembered while the vendor was asked has to stay.
      const remembered = (await repositories.lead.findById(id))?.contactSearches ?? {};

      return repositories.lead.updateIfContactUnchanged(
        { contactSearchedAt: now, id },
        { contactSearchedAt, contactSearches: withoutSearch(remembered, hash) },
      );
    },
  };
}

function markOnPerson(person: Person, hash: string): Mark {
  const { contactCheckedAt, contactClues, contactMatched, id } = person;
  const check = { contactCheckedAt: new Date(), contactClues: hash, contactMatched: null };

  return {
    end: async () => repositories.person.update(id, { contactMatched: false }),
    set: async () => repositories.person.replaceContactCheck(id, person, check),
    undo: async () =>
      repositories.person.replaceContactCheck(id, check, {
        contactCheckedAt,
        contactClues,
        contactMatched,
      }),
  };
}

/** What is known stays: it was read from the person's own profile, or found before. */
async function missingFactsOf(person: Person, found: FoundPerson) {
  const { company, companyId, email, linkedinUrl, location, name, profileUrl, role, xUrl } = person;
  const addresses = addressesOf(profileUrl, found);
  const isSameJob =
    role === null && (company === null || isSameCompanyName(company, found.company ?? ""));

  return {
    email: email ?? found.email,
    linkedinUrl: linkedinUrl ?? addresses.linkedinUrl,
    location: location ?? found.location,
    name: name ?? found.name,
    xUrl: xUrl ?? addresses.xUrl,
    ...(isSameJob && {
      company: company ?? found.company,
      companyId: companyId ?? (await employerIdOf(found, person)),
      role: found.role,
    }),
  };
}

async function addPhoto(person: Person, { avatarUrl }: FoundPerson): Promise<void> {
  if (person.avatarUrl === null) {
    await copyPhoto(person, [avatarUrl], engineConstants.pictures.timeoutMs);
  }
}

async function hasRemovedProfile({ profileUrls }: FoundPerson): Promise<boolean> {
  return (await removedProfilesOf(profileUrls)).size > 0;
}

/** The profile says who the lead is, so what is found belongs to the person everyone shares. */
async function searchOwnPerson(
  lead: LeadWithContext,
  target: PersonTarget,
  profileUrl: string,
): Promise<void> {
  const person = await (lead.person ?? ensurePerson(lead, profileUrl));

  if (person.email !== null || isMatched(person)) {
    return;
  }

  const found = await askOnce(
    lead,
    target,
    markOnPerson(person, target.hash),
    async (recordUsage) => lookUpPerson(target.clues, recordUsage),
  );

  if (found === null) {
    return;
  }

  if (await hasRemovedProfile(found)) {
    await removePerson(profileUrl);
    return;
  }

  const facts = await missingFactsOf(person, found);
  await repositories.person.update(person.id, { ...facts, contactMatched: true });
  await addPhoto(person, found);
  await deleteIfRemoved(profileUrl);
}

/**
 * Where a person is stored, which every organization shares. An address that was only typed does
 * not say that it is theirs, unless it is what led to them.
 */
function profileUrlOf({ profileUrls }: FoundPerson, clues: ContactClues): string | null {
  return (
    profileUrls.find(isReadableLinkedIn) ??
    (isMatchedByAddress(clues) ? clues.linkedinUrl : null) ??
    profileUrls.find(isLinkedInPerson) ??
    profileUrls.find(isXPerson) ??
    null
  );
}

async function storeContact(profileUrl: string, found: FoundPerson): Promise<Person> {
  const stored = await repositories.person.findByProfileUrl(profileUrl);
  const now = new Date();
  const check = { contactCheckedAt: now, contactClues: null, contactMatched: true };

  if (stored !== null) {
    const { company, enrichedAt, role } = stored;
    const known = { company, enrichedAt, role, ...(await missingFactsOf(stored, found)) };

    return repositories.person.upsert(profileUrl, { ...known, ...check });
  }

  const { company, email, location, name, role } = found;

  return repositories.person.upsert(profileUrl, {
    ...addressesOf(profileUrl, found),
    ...check,
    company,
    companyId: await employerIdOf(found, null),
    email,
    enrichedAt: now,
    location,
    name,
    role,
  });
}

/** Who an earlier search with the same details found, while they are still stored. */
async function foundEarlier(lead: LeadWithContext, target: ContactTarget): Promise<Person | null> {
  const personId = earlierSearchOf(lead, target)?.personId ?? null;
  return personId === null ? null : repositories.person.findById(personId);
}

/** Whoever has this address is found by it for free, once they were found. */
function addressIn({ linkedinUrl, xUrl }: ContactClues): string | null {
  return linkedinUrl ?? xUrl;
}

async function knownContactOf(lead: LeadWithContext, target: PersonTarget): Promise<Person | null> {
  const address = addressIn(target.clues);
  const stored = address === null ? [] : await repositories.person.listByAddresses([address]);
  const earlier = await foundEarlier(lead, target);
  const found = [...(earlier === null ? [] : [earlier]), ...stored].filter(isMatched);

  return found.find(({ email }) => email !== null) ?? found[0] ?? null;
}

async function askForContact(lead: LeadWithContext, target: PersonTarget): Promise<Person | null> {
  const { clues, hash } = target;
  const found = await askOnce(lead, target, markOnLead(lead, hash), async (recordUsage) =>
    lookUpPerson(clues, recordUsage),
  );
  const profileUrl = found === null ? null : profileUrlOf(found, clues);

  if (found === null || profileUrl === null) {
    return null;
  }

  if (await hasRemovedProfile(found)) {
    // A profile we asked about belongs to someone who does not want to be stored.
    for (const url of [clues.linkedinUrl, clues.xUrl].filter((sent) => sent !== null)) {
      await (found.profileUrls.includes(url) ? removePerson(url) : undefined);
    }

    return null;
  }

  const contact = await storeContact(profileUrl, found);
  await addPhoto(contact, found);

  return contact;
}

function isSameSearch(lead: LeadWithContext, searched: LeadWithContext): boolean {
  return (
    lead.contactRequestedAt?.getTime() === searched.contactRequestedAt?.getTime() &&
    hashOf(typedCluesOf(lead)) === hashOf(typedCluesOf(searched))
  );
}

/**
 * Remembers whom the search found, and puts them behind the lead unless they were taken off it
 * before, or the lead isn't the one any more that was searched.
 */
async function answerWith(
  searched: LeadWithContext,
  { clues, hash }: PersonTarget,
  contact: Person,
): Promise<void> {
  const lead = await repositories.lead.findById(searched.id);

  if (lead === null) {
    return;
  }

  const { contactRejected, contactRequestedAt, contactSearches, editedLinkedinUrl, editedXUrl } =
    lead;
  const profile = profileHash(contact.profileUrl);
  const isAddedAgain = [editedLinkedinUrl, editedXUrl].some((url) => isAddressOf(contact, url));
  const isRejected = contactRejected.includes(profile) && !isAddedAgain;
  // Added again after "Not them?", they have to be found by their own address once more.
  const isFree = !isRejected && isAddressOf(contact, addressIn(clues));
  const change =
    isRejected || !isSameSearch(lead, searched)
      ? {}
      : {
          ...changeContact(lead, { ...contact, employer: null }).data,
          contactRejected: contactRejected.filter((rejected) => rejected !== profile),
        };

  await repositories.lead.updateIfContactUnchanged(
    { ...foundLinksOf(lead), ...typedCluesOf(lead), contactRequestedAt },
    {
      ...change,
      contactSearches: isFree
        ? withoutSearch(contactSearches, hash)
        : withSearch(contactSearches, hash, isRejected ? null : contact.id),
    },
  );
}

/**
 * That this lead is the person who was typed is one organization's claim. The person is stored
 * under their own address, and only this lead points to them.
 */
async function searchTypedPerson(lead: LeadWithContext, target: PersonTarget): Promise<void> {
  const contact = (await knownContactOf(lead, target)) ?? (await askForContact(lead, target));

  if (contact !== null) {
    await answerWith(lead, target, contact);
    await deleteIfRemoved(contact.profileUrl);
  }
}

async function findSomeoneAt(lead: LeadWithContext, target: CompanyTarget): Promise<void> {
  const { domain, hash } = target;
  const earlier = await foundEarlier(lead, target);
  const profileUrl =
    earlier?.profileUrl ??
    (await askOnce(lead, target, markOnLead(lead, hash), async (recordUsage) =>
      findEmployee(lead, domain, recordUsage),
    ));

  if (profileUrl === null) {
    return;
  }

  try {
    await linkPerson(lead, profileUrl);
  } catch (err) {
    if (!(err instanceof VendorError)) {
      throw err;
    }

    // The search already says who it is, so the lead is linked without the profile's details.
    reportError(err, { extra: { leadId: lead.id, phase: "lead_contact_profile" } });
  }

  if (await deleteIfRemoved(profileUrl)) {
    return;
  }

  const { id: personId } = await ensurePerson(lead, profileUrl);
  const { contactSearchedAt, contactSearches } =
    (await repositories.lead.findById(lead.id)) ?? lead;

  await repositories.lead.updateIfContactUnchanged(
    { contactSearchedAt, id: lead.id },
    { contactSearches: withSearch(contactSearches, hash, personId) },
  );
}

export async function searchContact(lead: LeadWithContext, target: ContactTarget): Promise<void> {
  if (target.kind === "company") {
    await findSomeoneAt(lead, target);
  } else if (target.isTyped || target.ownProfileUrl === null) {
    await searchTypedPerson(lead, target);
  } else {
    await searchOwnPerson(lead, target, target.ownProfileUrl);
  }
}
