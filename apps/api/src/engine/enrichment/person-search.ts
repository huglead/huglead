import { type Person, repositories } from "@huglead/db";
import { shownCompaniesOf } from "../lead-facts.js";
import { hasUsableKey, reportMissingKey } from "../missing-key.js";
import {
  canonicalProfileUrl,
  deleteIfRemoved,
  isReadableLinkedIn,
  profileHash,
  removedProfilesOf,
} from "../person.js";
import { askOnce, markStep, readableAnswer } from "./contact-ask.js";
import { contactTargetOf, isAddressOf, type PersonTarget } from "./contact-clues.js";
import { endContactRequest, type RequestedLead } from "./contact-request.js";
import {
  contactAnswerOf,
  earlierSearchOf,
  needsContact,
  unfinishedSearchOf,
  withoutSearch,
} from "./contact-state.js";
import {
  answerWith,
  currentLeadOf,
  foundEarlier,
  rememberSearch,
  type SearchStep,
} from "./contact-store.js";
import { ensurePerson } from "./lead-person.js";
import { handleOf, type OwnSiteStep, searchOwnSite } from "./own-site-search.js";
import { NO_DETAILS } from "./people.js";
import { type FoundProfile, type ProfileClues, searchProfiles } from "./profile-search.js";
import { isBareName, isWholeName, siteNameOf } from "./proof.js";

const MAX_SEARCHED_LEADS = 20;

// Other organizations have leads of the same person, and the same clues are paid for only once.
async function foundElsewhere(
  { personId }: RequestedLead,
  target: PersonTarget,
): Promise<Person | null> {
  const searched =
    personId === null
      ? []
      : await repositories.lead.listContactSearches(personId, MAX_SEARCHED_LEADS);
  const [foundId] = searched.flatMap(
    (contactSearches) => earlierSearchOf({ contactSearches }, target)?.personId ?? [],
  );

  return foundId === undefined ? null : repositories.person.findById(foundId);
}

async function knownContactOf(lead: RequestedLead, target: PersonTarget): Promise<Person | null> {
  const { contactRejected, person } = lead;
  const { xUrl } = target.clues;
  const isTheirs = xUrl === null || (person !== null && isAddressOf(person, xUrl));
  const stored = isTheirs ? [] : await repositories.person.listByAddresses([xUrl]);
  const found = (await foundEarlier(lead, target)) ?? (await foundElsewhere(lead, target));
  const known = [...(found === null ? [] : [found]), ...stored].filter(
    ({ profileUrl }) => !contactRejected.includes(profileHash(profileUrl)),
  );

  return (
    known.find(({ email }) => email !== null) ??
    known.find(({ linkedinUrl }) => linkedinUrl !== null && isReadableLinkedIn(linkedinUrl)) ??
    null
  );
}

async function linkContact(
  lead: RequestedLead,
  { hash }: PersonTarget,
  person: Person,
): Promise<SearchStep> {
  const isLinked = await answerWith(lead, { address: null, hash }, person);
  await deleteIfRemoved(person.profileUrl);

  return isLinked ? "go_on" : "done";
}

// The name of jane-doe.example is found wherever a Jane Doe is, so it is no second proof.
function siteNamesOf(domain: string | null, isOwn: (name: string) => boolean): string[] {
  const name = domain === null ? null : siteNameOf(domain);
  return name === null || isOwn(name) ? [] : [name];
}

function profileCluesOf(
  { siteUrl }: RequestedLead,
  { clues: { employer, name, xUrl } }: PersonTarget,
): ProfileClues | null {
  if (name === null) {
    return null;
  }

  const fullName = `${name.first} ${name.last}`;
  const person = { handle: xUrl === null ? null : handleOf(xUrl), name };
  const site = siteUrl === null ? null : new URL(siteUrl).hostname;
  const companies = [
    ...(employer.name === null ? [] : [employer.name]),
    // An employer may share their last name or handle. A site they share is then about themselves.
    ...siteNamesOf(employer.domain, (text) => isWholeName(text, { handle: null, name })),
    ...siteNamesOf(site, (text) => isWholeName(text, person) || isBareName(text, person)),
  ];
  const place = employer.name ?? employer.domain ?? site;

  return place === null || companies.length === 0 ? null : { companies, fullName, place };
}

async function rememberMiss(
  lead: RequestedLead,
  { hash, isTyped }: PersonTarget,
): Promise<SearchStep> {
  const { person } = lead;
  await rememberSearch(lead, hash, null);

  if (!isTyped && person !== null) {
    await repositories.person.replaceContactCheck(person.id, person, {
      contactCheckedAt: new Date(),
      contactClues: hash,
      contactMatched: false,
    });
  }

  return "done";
}

async function endUnfinished(lead: RequestedLead): Promise<SearchStep> {
  await endContactRequest(lead, "failed");
  return "done";
}

async function storeProfile({ name, profileUrl }: FoundProfile): Promise<Person | null> {
  if ((await removedProfilesOf([profileUrl])).size > 0) {
    return null;
  }

  const person = await repositories.person.createIfMissing(profileUrl, {
    ...NO_DETAILS,
    enrichedAt: null,
    linkedinUrl: profileUrl,
    name,
  });

  return (await deleteIfRemoved(profileUrl)) ? null : person;
}

async function searchWeb(lead: RequestedLead, target: PersonTarget): Promise<SearchStep> {
  const { contactRejected, contactRequestedAt, id: leadId } = lead;
  const earlier = unfinishedSearchOf(lead, target);
  const isAccountUnread = earlier?.unfinishedAt === "bio";
  const isAnswerLost =
    earlier?.unfinishedAt === "web" && new Date(earlier.at) >= contactRequestedAt;
  const clues = profileCluesOf(lead, target);

  if (isAnswerLost || earlier?.unfinishedAt === "unread") {
    return endUnfinished(lead);
  }

  if (clues === null) {
    return isAccountUnread ? endUnfinished(lead) : rememberMiss(lead, target);
  }

  if (!hasUsableKey("CONTEXT_DEV_API_KEY")) {
    await reportMissingKey("CONTEXT_DEV_API_KEY");
    return endUnfinished(lead);
  }

  const asked = await askOnce(lead, "web", markStep(lead, target.hash, "web"), async (record) =>
    readableAnswer(async () => searchProfiles(clues, record), { leadId, phase: "profile_search" }),
  );

  if (asked === null) {
    return "done";
  }

  const [profile, ...others] = (asked.answer ?? []).filter(
    ({ profileUrl }) => !contactRejected.includes(profileHash(profileUrl)),
  );
  const isOnlyOne = profile !== undefined && others.length === 0;
  const person = isOnlyOne ? await storeProfile(profile) : null;

  if (person !== null) {
    return linkContact(lead, target, person);
  }

  if (!isAccountUnread) {
    return rememberMiss(lead, target);
  }

  await rememberSearch(lead, target.hash, null, { unfinishedAt: "unread" });
  return endUnfinished(lead);
}

async function rememberOwnSite(
  searched: RequestedLead,
  target: PersonTarget,
  reached: OwnSiteStep,
): Promise<SearchStep> {
  const lead = await currentLeadOf(searched);

  if (lead === null) {
    return "done";
  }

  const next = contactTargetOf(lead, (await shownCompaniesOf([lead])).get(lead.id));

  if (!needsContact(lead) || next?.kind !== "person" || contactAnswerOf(lead, next) !== null) {
    return "go_on";
  }

  const wasWebAsked = unfinishedSearchOf(searched, target)?.unfinishedAt === "unread";
  const isNothingNew = next.hash === target.hash && lead.siteUrl === searched.siteUrl;

  if (wasWebAsked && isNothingNew) {
    return rememberMiss(lead, next);
  }

  const contactSearches = withoutSearch(lead.contactSearches, target.hash);
  const isMarked = await markStep({ ...lead, contactSearches }, next.hash, reached).set();

  return isMarked ? "go_on" : "done";
}

function isOwnSiteDue(lead: RequestedLead, target: PersonTarget): boolean {
  switch (unfinishedSearchOf(lead, target)?.unfinishedAt) {
    case "bio":
    case "unread":
      return hasUsableKey("SOCIALDATA_API_KEY");
    case "site":
    case "web":
      return false;
    case "account":
    case undefined:
      return true;
  }
}

export async function searchPerson(lead: RequestedLead, target: PersonTarget): Promise<SearchStep> {
  const { xUrl } = target.clues;

  if (xUrl !== null && lead.person === null && canonicalProfileUrl(lead.personKey) === xUrl) {
    await ensurePerson(lead, xUrl);
    return "go_on";
  }

  const known = await knownContactOf(lead, target);

  if (known !== null) {
    return linkContact(lead, target, known);
  }

  if (xUrl === null || !isOwnSiteDue(lead, target)) {
    return searchWeb(lead, target);
  }

  if (await deleteIfRemoved(xUrl)) {
    return "done";
  }

  const reached = await searchOwnSite(lead, target, xUrl);
  return reached === null ? "done" : rememberOwnSite(lead, target, reached);
}
