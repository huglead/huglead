import { type LeadWithContext, type Person, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { hashOf } from "../fingerprint.js";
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
import { askOnce, type Mark, markOnLead, markOnPerson, requestMark } from "./contact-ask.js";
import { changeContact, foundLinksOf } from "./contact-change.js";
import {
  type CompanyTarget,
  type ContactClues,
  type ContactTarget,
  isAddressOf,
  type LinkedInTarget,
  type PersonTarget,
  typedCluesOf,
} from "./contact-clues.js";
import { isMatchedByAddress } from "./contact-match.js";
import type { RequestedLead } from "./contact-request.js";
import {
  earlierSearchOf,
  isMatched,
  isRecentCheck,
  type SearchDetails,
  withoutSearch,
  withSearch,
} from "./contact-state.js";
import { findEmail, type FoundEmail } from "./email-finder.js";
import { rankReachable, type Reachable } from "./find-employee.js";
import {
  addressesOf,
  areDetailsCurrent,
  employerIdOf,
  ensurePerson,
  linkTo,
} from "./lead-person.js";
import { findPeopleAt, type PersonAtCompany } from "./people-at-company.js";
import { type FoundPerson, lookUpPerson, NO_DETAILS } from "./people.js";
import type { AskedFor } from "./treg-finder.js";

export type SearchStep = "done" | "person_found";
type EmailAnswer = FoundEmail & Pick<Person, "contactCheckedAt">;

interface AnsweredSearch {
  address: string | null;
  hash: string;
}

async function missingFactsOf(person: Person, found: FoundPerson) {
  const { company, companyId, email, linkedinUrl, location, name, profileUrl, role, xUrl } = person;
  const addresses = addressesOf(profileUrl, found);
  const isSameJob =
    role === null && (company === null || isSameCompanyName(company, found.company ?? ""));

  return {
    email: email ?? found.email ?? undefined,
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
    {
      ...markOnPerson(person, target.hash),
      end: async () => repositories.person.update(person.id, { contactMatched: false }),
    },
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

async function foundEarlier(lead: LeadWithContext, target: ContactTarget): Promise<Person | null> {
  const personId = earlierSearchOf(lead, target)?.personId ?? null;
  return personId === null ? null : repositories.person.findById(personId);
}

function addressIn({ linkedinUrl, xUrl }: ContactClues): string | null {
  return linkedinUrl ?? xUrl;
}

async function knownContactOf(lead: LeadWithContext, target: PersonTarget): Promise<Person | null> {
  const address = addressIn(target.clues);
  const stored = address === null ? [] : await repositories.person.listByAddresses([address]);
  const earlier = await foundEarlier(lead, target);
  const found = [...(earlier === null ? [] : [earlier]), ...stored].filter(
    (person) => person.email !== null || isMatched(person),
  );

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

async function answerWith(
  searched: LeadWithContext,
  { address, hash }: AnsweredSearch,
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
  const isFree = !isRejected && isAddressOf(contact, address);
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

async function searchTypedPerson(lead: LeadWithContext, target: PersonTarget): Promise<void> {
  const { clues, hash } = target;
  const contact = (await knownContactOf(lead, target)) ?? (await askForContact(lead, target));

  if (contact !== null) {
    await answerWith(lead, { address: addressIn(clues), hash }, contact);
    await deleteIfRemoved(contact.profileUrl);
  }
}

function askedFor({ contactRequestedAt: requestedAt, id: leadId }: RequestedLead): AskedFor {
  return { leadId, requestedAt };
}

async function knownEmailOf({ hash, linkedinUrl }: LinkedInTarget): Promise<EmailAnswer | null> {
  const people = await repositories.person.listByAddresses([linkedinUrl]);

  return (
    people.find(({ email }) => email !== null) ??
    people.find(
      ({ contactCheckedAt, contactClues, contactMatched }) =>
        contactClues === hash && contactMatched === false && isRecentCheck(contactCheckedAt),
    ) ??
    null
  );
}

async function emailOf(
  lead: RequestedLead,
  target: LinkedInTarget,
  mark: Mark,
): Promise<EmailAnswer | null> {
  const { linkedinUrl } = target;
  const known = await knownEmailOf(target);

  if (known !== null) {
    return known;
  }

  const found = await askOnce(lead, target, mark, async (recordUsage) =>
    findEmail(linkedinUrl, askedFor(lead), recordUsage),
  );

  return found === null || (await deleteIfRemoved(linkedinUrl))
    ? null
    : { ...found, contactCheckedAt: new Date() };
}

async function saveEmail(
  person: Person,
  { hash }: LinkedInTarget,
  { contactCheckedAt, email, name }: EmailAnswer,
): Promise<Person> {
  const found = {
    contactCheckedAt,
    contactClues: hash,
    contactMatched: email !== null,
    ...(email !== null && { email: person.email ?? email, name: person.name ?? name }),
  };
  await repositories.person.update(person.id, found);

  return { ...person, ...found };
}

async function searchOwnEmail(lead: RequestedLead, target: LinkedInTarget): Promise<void> {
  const own = lead.person ?? (await ensurePerson(lead, target.linkedinUrl));

  if (own.email !== null) {
    return;
  }

  const answer = await emailOf(lead, target, markOnPerson(own, target.hash));
  const person = await repositories.person.findById(own.id);

  if (answer !== null && person !== null) {
    await saveEmail(person, target, answer);
  }
}

async function rememberSearch(
  { id }: LeadWithContext,
  hash: string,
  personId: string | null,
  details: SearchDetails,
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

async function searchTypedEmail(lead: RequestedLead, target: LinkedInTarget): Promise<void> {
  const { hash, linkedinUrl } = target;
  const { contactPerson } = lead;
  const answer = await emailOf(lead, target, requestMark(lead));

  if (answer === null) {
    return;
  }

  const person =
    contactPerson !== null && isAddressOf(contactPerson, linkedinUrl)
      ? contactPerson
      : await repositories.person.createIfMissing(linkedinUrl, {
          ...NO_DETAILS,
          enrichedAt: null,
          linkedinUrl,
        });
  const contact = await saveEmail(person, target, answer);

  if (contact.email === null) {
    await rememberSearch(lead, hash, null, { searchedAt: answer.contactCheckedAt });
  } else {
    await answerWith(lead, { address: linkedinUrl, hash }, contact);
  }
}

async function searchEmail(lead: RequestedLead, target: LinkedInTarget): Promise<void> {
  const { isOwn, linkedinUrl } = target;

  if (!(await deleteIfRemoved(linkedinUrl))) {
    await (isOwn ? searchOwnEmail(lead, target) : searchTypedEmail(lead, target));
    await deleteIfRemoved(linkedinUrl);
  }
}

async function storePersonAt({
  details,
  profileUrl,
}: Reachable<PersonAtCompany>): Promise<Person | null> {
  const person = await repositories.person.createIfMissing(profileUrl, {
    ...NO_DETAILS,
    enrichedAt: null,
    linkedinUrl: profileUrl,
  });
  const known = areDetailsCurrent(person)
    ? person
    : { ...person, company: null, companyId: null, role: null };
  await repositories.person.update(person.id, await missingFactsOf(known, details));

  return (await deleteIfRemoved(profileUrl)) ? null : person;
}

async function askForSomeoneAt(lead: RequestedLead, target: CompanyTarget): Promise<Person | null> {
  const found = await askOnce(lead, target, requestMark(lead), async (recordUsage) =>
    findPeopleAt(target, askedFor(lead), recordUsage),
  );
  const current = found === null ? null : await repositories.lead.findById(lead.id);

  if (found === null || current === null) {
    return null;
  }

  const people: Person[] = [];

  for (const employee of await rankReachable(found, current)) {
    const person = await storePersonAt(employee);
    people.push(...(person === null ? [] : [person]));
  }

  const [best = null, next] = people;
  await rememberSearch(lead, target.hash, best?.id ?? null, { nextPersonId: next?.id });

  return best;
}

async function findSomeoneAt(lead: RequestedLead, target: CompanyTarget): Promise<boolean> {
  const person = (await foundEarlier(lead, target)) ?? (await askForSomeoneAt(lead, target));
  return person !== null && linkTo(lead, person);
}

export async function searchContact(
  lead: RequestedLead,
  target: ContactTarget,
): Promise<SearchStep> {
  if (target.kind === "company") {
    return (await findSomeoneAt(lead, target)) ? "person_found" : "done";
  }

  if (target.kind === "linkedin") {
    await searchEmail(lead, target);
  } else if (target.isTyped || target.ownProfileUrl === null) {
    await searchTypedPerson(lead, target);
  } else {
    await searchOwnPerson(lead, target, target.ownProfileUrl);
  }

  return "done";
}
