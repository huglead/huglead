import {
  type ContactCheck,
  foundLeadStatuses,
  type LeadWithContext,
  type Person,
  type PersonData,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import { ownPosts } from "../grading/copied-posts.js";
import {
  isCompanyKey,
  isReadableLinkedIn,
  isRedditPerson,
  isXPerson,
  profileHash,
  removedProfilesOf,
  removePerson,
} from "../person.js";
import { copyLogo, copyPhoto } from "../pictures.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { queueRechecks } from "../targeting/recheck.js";
import { accountAfterRead, hasLittleKarma, isReadTooEarly } from "../targeting/throwaway.js";
import { usageRecorder } from "../usage.js";
import { resolvedBio, shortLinkResolver } from "./bio.js";
import {
  companiesOf,
  foundCompanyIdOf,
  identityOf,
  knownCompanyOf,
  newJobOf,
  provenCompanyOf,
} from "./company.js";
import { profileCluesOf, typedCluesOf } from "./contact-clues.js";
import type { ProfileAnswer } from "./lead-profile.js";
import { lookUpPaidProfile } from "./paid-profile.js";
import {
  type FoundPerson,
  lookUpPerson,
  NO_DETAILS,
  NOTHING_FOUND,
  type PersonDetails,
} from "./people.js";

export type LookupOutcome = "linked" | "nothing_found" | "paid_by_another_lead" | "removed";

interface ProfileLookup {
  answer: ProfileAnswer;
  check?: ContactCheck;
  isFreeMiss?: boolean;
}

interface PersonFacts extends ProfileLookup {
  headline: string | null;
}

type StoredEmployer = Pick<Person, "company" | "companyId" | "foundCompanyId">;

interface LinkOptions {
  keepsProfile?: boolean;
}

interface SavedPerson {
  isNew: boolean;
  person: Person;
}

function isRecent(date: Date | null): boolean {
  return date !== null && Date.now() - date.getTime() < engineConstants.personRefreshMs;
}

function isFresh(person: Person | null): person is Person {
  if (person === null) {
    return false;
  }

  const { contactCheckedAt, contactClues, enrichedAt, location, profileUrl, role } = person;

  if (currentUnpaidRun() === undefined || isRedditPerson(profileUrl)) {
    return isRecent(enrichedAt);
  }

  const isDescribed = !isXPerson(profileUrl) && (role !== null || location !== null);
  const askedAt = contactClues === null ? contactCheckedAt : enrichedAt;

  return isRecent(askedAt) || (isDescribed && isRecent(enrichedAt));
}

export function areDetailsCurrent({ createdAt, enrichedAt }: Person): boolean {
  return isRecent(enrichedAt ?? createdAt);
}

export async function linkTo(
  lead: LeadWithContext,
  { id: personId }: Pick<Person, "id">,
): Promise<boolean> {
  const { contactPersonId, id, personKey } = lead;
  const asSearched = { ...typedCluesOf(lead), contactPersonId };

  return repositories.lead.updateIfContactUnchanged(
    { id, statuses: foundLeadStatuses, ...(isCompanyKey(personKey) && asSearched) },
    { personId },
  );
}

async function lookUpProfile(lead: LeadWithContext, profileUrl: string): Promise<ProfileLookup> {
  const { id: leadId, productId } = lead;

  if (currentUnpaidRun() === undefined || isRedditPerson(profileUrl)) {
    const { domain, name } = knownCompanyOf(lead);
    const employer = { domain, name };
    return { answer: await lookUpPaidProfile({ employer, leadId, productId, profileUrl }) };
  }

  const [companies, person] = await Promise.all([
    companiesOf([lead]),
    repositories.person.findByProfileUrl(profileUrl),
  ]);
  const company = provenCompanyOf(lead, companies.get(leadId));
  const clues = profileCluesOf(lead, { person, profileUrl }, company);

  if (clues === null) {
    return { answer: "no_match" };
  }

  let isFree = false;
  const keepsCheck =
    person !== null && person.contactClues !== null && isRecent(person.contactCheckedAt);
  const recordUsage = usageRecorder({ leadId, productId });
  const found = await lookUpPerson(clues, async (usage) => {
    isFree = usage.costMicros === 0;
    await recordUsage(usage);
  });

  return {
    answer: found ?? "no_match",
    isFreeMiss: found === null && isFree,
    ...(!keepsCheck && {
      check: { contactCheckedAt: new Date(), contactClues: null, contactMatched: null },
    }),
  };
}

export async function lookedUpEmployerOf(
  {
    company,
    companyDomain,
    companyLinkedinUrl,
  }: Pick<FoundPerson, "company" | "companyDomain" | "companyLinkedinUrl">,
  current: StoredEmployer | null,
): Promise<StoredEmployer | undefined> {
  const identity = identityOf({ domain: companyDomain, linkedinUrl: companyLinkedinUrl });

  if (identity !== null) {
    const { id } = await repositories.company.findOrCreate(identity);
    return { company, companyId: id, foundCompanyId: id };
  }

  if (company === null) {
    return undefined;
  }

  return current !== null && isSameCompanyName(current.company ?? "", company)
    ? { company, companyId: current.companyId, foundCompanyId: current.foundCompanyId }
    : { company, companyId: null, foundCompanyId: null };
}

export function addressesOf(
  profileUrl: string,
  { profileUrls }: FoundPerson,
): Pick<PersonData, "linkedinUrl" | "xUrl"> {
  return {
    linkedinUrl: [...profileUrls, profileUrl].find(isReadableLinkedIn),
    xUrl: [profileUrl, ...profileUrls].find(isXPerson),
  };
}

function authorOf({ topSignal }: LeadWithContext): PersonDetails {
  return {
    ...NO_DETAILS,
    company: topSignal?.companyName ?? null,
    name: topSignal?.authorName ?? null,
  };
}

function employerWithoutLookup(
  { topSignal }: LeadWithContext,
  current: Person | null,
  company: string | null,
): Pick<PersonData, "company"> & Partial<StoredEmployer> {
  const name = newJobOf({ person: current, topSignal })?.name ?? null;

  return name === null || isSameCompanyName(name, company ?? "")
    ? { company }
    : { company: name, companyId: null, foundCompanyId: null };
}

function enrichedAtAfter(
  { answer, isFreeMiss = false }: ProfileLookup,
  current: Person | null,
): Date | null {
  if (isFreeMiss) {
    return current?.enrichedAt ?? null;
  }

  return answer === "not_asked" ? null : new Date();
}

async function savePerson(
  lead: LeadWithContext,
  profileUrl: string,
  { headline, ...lookup }: PersonFacts,
): Promise<SavedPerson> {
  const { answer, check } = lookup;
  const isFound = typeof answer !== "string";
  const found = isFound ? answer : NOTHING_FOUND;
  const current = await repositories.person.findByProfileUrl(profileUrl);
  const known = current ?? (isFound ? NO_DETAILS : authorOf(lead));
  const employer = await lookedUpEmployerOf(found, current);

  const person = await repositories.person.upsert(profileUrl, {
    ...accountAfterRead(found, current),
    ...addressesOf(profileUrl, found),
    ...check,
    ...(employer ?? employerWithoutLookup(lead, current, known.company)),
    ...(found.email !== null && { email: found.email }),
    enrichedAt: enrichedAtAfter(lookup, current),
    headline: headline ?? undefined,
    location: found.location ?? known.location,
    name: found.name ?? known.name,
    role: found.role ?? known.role,
  });

  return { isNew: current === null, person };
}

export async function storePerson(
  lead: LeadWithContext,
  profileUrl: string,
  lookup: ProfileLookup,
): Promise<Person> {
  const { answer } = lookup;
  const { previewTimeoutMs, timeoutMs: usualTimeoutMs } = engineConstants.pictures;
  const timeoutMs = currentUnpaidRun() === undefined ? usualTimeoutMs : previewTimeoutMs;
  const found = typeof answer === "string" ? NOTHING_FOUND : answer;
  const { avatarUrl, companyLogoUrl, headline } = found;
  const { topSignal } = lead;
  await queueRechecks({ profileUrl }, { found, readerId: lead.id });
  const { isNew, person } = await savePerson(lead, profileUrl, {
    ...lookup,
    headline: await resolvedBio(
      headline ?? topSignal?.authorHeadline,
      shortLinkResolver(timeoutMs),
    ),
  });

  const isRetry = answer === "not_asked" && !isNew;
  const photoUrls = isRetry ? [] : [avatarUrl, topSignal?.authorAvatarUrl];

  await Promise.all([
    copyPhoto(person, photoUrls, timeoutMs),
    copyLogo(foundCompanyIdOf(person), [companyLogoUrl], timeoutMs),
  ]);
  await linkTo(lead, person);

  return person;
}

export async function ensurePerson(lead: LeadWithContext, profileUrl: string): Promise<Person> {
  const stored = await repositories.person.findByProfileUrl(profileUrl);

  if (stored === null) {
    return storePerson(lead, profileUrl, { answer: "not_asked" });
  }

  await linkTo(lead, stored);
  return stored;
}

export async function linkKnown(lead: LeadWithContext, profileUrl: string): Promise<void> {
  const stored = await repositories.person.findByProfileUrl(profileUrl);

  if (stored !== null && areDetailsCurrent(stored)) {
    await linkTo(lead, stored);
  }
}

async function mustBeReadAgain(lead: LeadWithContext, person: Person): Promise<boolean> {
  if (!hasLittleKarma(person)) {
    return false;
  }

  const { id, topSignal } = lead;
  const linked = ownPosts(lead, await repositories.signalGrade.listByLeadIds([id]));
  const shown = topSignal === null ? [] : [topSignal];

  return isReadTooEarly(person, [...shown, ...linked.map(({ signal }) => signal)]);
}

async function linkIfFresh(
  lead: LeadWithContext,
  profileUrl: string,
  { keepsProfile = false }: LinkOptions,
): Promise<boolean> {
  const stored = await repositories.person.findByProfileUrl(profileUrl);
  const isKept = keepsProfile && stored !== null && stored.enrichedAt !== null;

  if ((!isKept && !isFresh(stored)) || (await mustBeReadAgain(lead, stored))) {
    return false;
  }

  await linkTo(lead, stored);
  return true;
}

async function refreshPerson(
  lead: LeadWithContext,
  profileUrl: string,
  options: LinkOptions,
): Promise<LookupOutcome> {
  if (await linkIfFresh(lead, profileUrl, options)) {
    return "linked";
  }

  const lookup = await lookUpProfile(lead, profileUrl);
  const { answer } = lookup;
  const profileUrls = typeof answer === "string" ? [] : answer.profileUrls;

  if ((await removedProfilesOf(profileUrls)).size > 0) {
    await removePerson(profileUrl);
    return "removed";
  }

  await storePerson(lead, profileUrl, lookup);
  return typeof answer === "string" ? "nothing_found" : "linked";
}

async function linkUnread(lead: LeadWithContext, profileUrl: string): Promise<void> {
  if (lead.person === null) {
    await queueRechecks({ leadId: lead.id }, { readerId: lead.id });
  }

  await linkKnown(lead, profileUrl);
}

export async function linkPerson(
  lead: LeadWithContext,
  profileUrl: string,
  options: LinkOptions = {},
): Promise<LookupOutcome> {
  if (await linkIfFresh(lead, profileUrl, options)) {
    return "linked";
  }

  const claimKey = `engine:enrich:${profileHash(profileUrl)}`;

  if (!(await claimOnce(claimKey, time.FIVE_MINUTES))) {
    await linkUnread(lead, profileUrl);
    return "paid_by_another_lead";
  }

  try {
    return await refreshPerson(lead, profileUrl, options);
  } catch (err) {
    await linkUnread(lead, profileUrl);
    throw err;
  } finally {
    await releaseClaim(claimKey);
  }
}
