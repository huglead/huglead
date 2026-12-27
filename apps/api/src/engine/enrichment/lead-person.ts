import {
  foundLeadStatuses,
  type LeadWithContext,
  type Person,
  type PersonData,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import {
  isReadableLinkedIn,
  isXPerson,
  profileHash,
  removedProfilesOf,
  removePerson,
} from "../person.js";
import { copyLogo, copyPhoto } from "../pictures.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { usageRecorder } from "../usage.js";
import { resolvedBio, shortLinkResolver } from "./bio.js";
import { companyDomainOf, type ProfileAnswer } from "./lead-profile.js";
import { lookUpPaidProfile } from "./paid-profile.js";
import {
  type FoundPerson,
  lookUpPerson,
  NO_DETAILS,
  NOTHING_FOUND,
  type PersonDetails,
} from "./people.js";

export type LookupOutcome = "linked" | "paid_by_another_lead" | "removed";

interface PersonFacts {
  answer: ProfileAnswer;
  headline: string | null;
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

  const { contactCheckedAt, enrichedAt, profileUrl } = person;

  if (currentUnpaidRun() === undefined) {
    return isRecent(enrichedAt);
  }

  // Outside a preview nobody is asked about an X profile, so enrichedAt says nothing about it.
  return isRecent(contactCheckedAt) || (!isXPerson(profileUrl) && isRecent(enrichedAt));
}

function areDetailsCurrent({ createdAt, enrichedAt }: Person): boolean {
  return isRecent(enrichedAt ?? createdAt);
}

async function linkTo({ id: leadId }: LeadWithContext, { id: personId }: Person): Promise<void> {
  await repositories.lead.updateIfStatus(leadId, foundLeadStatuses, { personId });
}

async function lookUpProfile(lead: LeadWithContext, profileUrl: string): Promise<ProfileAnswer> {
  const clues = { leadId: lead.id, productId: lead.productId, profileUrl };

  if (currentUnpaidRun() === undefined) {
    return lookUpPaidProfile(clues);
  }

  const companyDomain = companyDomainOf(lead);
  return (await lookUpPerson({ companyDomain, profileUrl }, usageRecorder(clues))) ?? "no_match";
}

async function employerIdOf(
  { company, companyDomain, companyLinkedinUrl }: FoundPerson,
  current: Person | null,
): Promise<string | null | undefined> {
  if (companyDomain !== null) {
    return (await repositories.company.findOrCreate({ domain: companyDomain })).id;
  }

  if (current?.companyId != null && isSameCompanyName(current.company ?? "", company ?? "")) {
    return current.companyId;
  }

  if (companyLinkedinUrl !== null) {
    return (await repositories.company.findOrCreate({ linkedinUrl: companyLinkedinUrl })).id;
  }

  return company === null ? undefined : null;
}

function addressesOf(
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

async function savePerson(
  lead: LeadWithContext,
  profileUrl: string,
  { answer, headline }: PersonFacts,
): Promise<SavedPerson> {
  const isFound = typeof answer !== "string";
  const found = isFound ? answer : NOTHING_FOUND;
  const current = await repositories.person.findByProfileUrl(profileUrl);
  const known = current ?? (isFound ? NO_DETAILS : authorOf(lead));
  const companyId = await employerIdOf(found, current);
  const now = new Date();

  const person = await repositories.person.upsert(profileUrl, {
    ...addressesOf(profileUrl, found),
    company: companyId === undefined ? known.company : found.company,
    companyId,
    contactCheckedAt: currentUnpaidRun() === undefined ? undefined : now,
    email: found.email ?? known.email,
    enrichedAt: answer === "not_asked" ? null : now,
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
  answer: ProfileAnswer,
): Promise<void> {
  const { previewTimeoutMs, timeoutMs: usualTimeoutMs } = engineConstants.pictures;
  const timeoutMs = currentUnpaidRun() === undefined ? usualTimeoutMs : previewTimeoutMs;
  const { avatarUrl, companyLogoUrl, headline } =
    typeof answer === "string" ? NOTHING_FOUND : answer;
  const { topSignal } = lead;
  const { isNew, person } = await savePerson(lead, profileUrl, {
    answer,
    headline: await resolvedBio(
      headline ?? topSignal?.authorHeadline,
      shortLinkResolver(timeoutMs),
    ),
  });

  const isRetry = answer === "not_asked" && !isNew;
  const photoUrls = isRetry ? [] : [avatarUrl, topSignal?.authorAvatarUrl];

  await Promise.all([
    copyPhoto(person, photoUrls, timeoutMs),
    copyLogo(person.companyId, [companyLogoUrl], timeoutMs),
  ]);
  await linkTo(lead, person);
}

async function linkKnown(lead: LeadWithContext, profileUrl: string): Promise<void> {
  const stored = await repositories.person.findByProfileUrl(profileUrl);

  if (stored !== null && areDetailsCurrent(stored)) {
    await linkTo(lead, stored);
  }
}

async function linkIfFresh(lead: LeadWithContext, profileUrl: string): Promise<boolean> {
  const stored = await repositories.person.findByProfileUrl(profileUrl);

  if (!isFresh(stored)) {
    return false;
  }

  await linkTo(lead, stored);
  return true;
}

async function refreshPerson(lead: LeadWithContext, profileUrl: string): Promise<LookupOutcome> {
  if (await linkIfFresh(lead, profileUrl)) {
    return "linked";
  }

  const answer = await lookUpProfile(lead, profileUrl);
  const profileUrls = typeof answer === "string" ? [] : answer.profileUrls;

  if ((await removedProfilesOf(profileUrls)).size > 0) {
    await removePerson(profileUrl);
    return "removed";
  }

  await storePerson(lead, profileUrl, answer);
  return "linked";
}

export async function linkPerson(
  lead: LeadWithContext,
  profileUrl: string,
): Promise<LookupOutcome> {
  if (await linkIfFresh(lead, profileUrl)) {
    return "linked";
  }

  const claimKey = `engine:enrich:${profileHash(profileUrl)}`;

  if (!(await claimOnce(claimKey, time.FIVE_MINUTES))) {
    await linkKnown(lead, profileUrl);
    return "paid_by_another_lead";
  }

  try {
    return await refreshPerson(lead, profileUrl);
  } catch (err) {
    await linkKnown(lead, profileUrl);
    throw err;
  } finally {
    await releaseClaim(claimKey);
  }
}
