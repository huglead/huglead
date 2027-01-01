import { type Person, repositories } from "@huglead/db";
import { deleteIfRemoved } from "../person.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { queueRechecks } from "../targeting/recheck.js";
import { askOnce, type Mark, markOnPerson, requestMark } from "./contact-ask.js";
import {
  type CompanyTarget,
  type ContactTarget,
  isAddressOf,
  type LinkedInTarget,
} from "./contact-clues.js";
import type { RequestedLead } from "./contact-request.js";
import { isRecentCheck } from "./contact-state.js";
import { answerWith, foundEarlier, rememberSearch, type SearchStep } from "./contact-store.js";
import { findEmail, type FoundEmail } from "./email-finder.js";
import { rankReachable, type Reachable } from "./find-employee.js";
import {
  addressesOf,
  areDetailsCurrent,
  ensurePerson,
  linkTo,
  lookedUpEmployerOf,
} from "./lead-person.js";
import { findPeopleAt, type PersonAtCompany } from "./people-at-company.js";
import { type FoundPerson, NO_DETAILS } from "./people.js";
import { searchPerson } from "./person-search.js";
import type { AskedFor } from "./treg-finder.js";

type EmailAnswer = FoundEmail & Pick<Person, "contactCheckedAt">;

async function missingFactsOf(person: Person, found: FoundPerson) {
  const { company, email, linkedinUrl, location, name, profileUrl, role, xUrl } = person;
  const addresses = addressesOf(profileUrl, found);
  const isSameEmployer = company === null || isSameCompanyName(company, found.company ?? "");

  return {
    email: email ?? found.email ?? undefined,
    linkedinUrl: linkedinUrl ?? addresses.linkedinUrl,
    location: location ?? found.location,
    name: name ?? found.name,
    xUrl: xUrl ?? addresses.xUrl,
    ...(isSameEmployer && {
      ...(await lookedUpEmployerOf(found, person)),
      company: company ?? found.company,
      role: role ?? found.role,
    }),
  };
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

  const asked = await askOnce(lead, "email", mark, async (recordUsage) =>
    findEmail(linkedinUrl, askedFor(lead), recordUsage),
  );

  return asked === null || (await deleteIfRemoved(linkedinUrl))
    ? null
    : { ...asked.answer, contactCheckedAt: new Date() };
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

async function storePersonAt(
  { details, profileUrl }: Reachable<PersonAtCompany>,
  searchedId: string,
): Promise<Person | null> {
  await queueRechecks({ profileUrl }, { exceptId: searchedId });
  const person = await repositories.person.createIfMissing(profileUrl, {
    ...NO_DETAILS,
    enrichedAt: null,
    linkedinUrl: profileUrl,
  });
  const known = areDetailsCurrent(person)
    ? person
    : { ...person, company: null, companyId: null, foundCompanyId: null, role: null };
  await repositories.person.update(person.id, await missingFactsOf(known, details));

  return (await deleteIfRemoved(profileUrl)) ? null : person;
}

async function askForSomeoneAt(lead: RequestedLead, target: CompanyTarget): Promise<Person | null> {
  const asked = await askOnce(lead, "people", requestMark(lead), async (recordUsage) =>
    findPeopleAt(target, askedFor(lead), recordUsage),
  );
  const current = asked === null ? null : await repositories.lead.findById(lead.id);

  if (asked === null || current === null) {
    return null;
  }

  const people: Person[] = [];

  for (const employee of await rankReachable(asked.answer, current)) {
    const person = await storePersonAt(employee, lead.id);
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
  switch (target.kind) {
    case "company":
      return (await findSomeoneAt(lead, target)) ? "go_on" : "done";
    case "linkedin":
      await searchEmail(lead, target);
      return "done";
    case "person":
      return searchPerson(lead, target);
  }
}
