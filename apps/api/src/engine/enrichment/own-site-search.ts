import { type Lead, type Person, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { engineConstants } from "../constants.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { hasUsableKey, reportMissingKey } from "../missing-key.js";
import { personNameOf } from "../person-name.js";
import { deleteIfRemoved, profileHash, removedProfilesOf, removePerson } from "../person.js";
import { copyPhoto } from "../pictures.js";
import { readXAccount, type XAccount } from "../vendors/socialdata.js";
import { resolvedBio, shortLinkResolver, siteInBio } from "./bio.js";
import { knownCompanyOf } from "./company.js";
import { askOnce, markStep, readableAnswer } from "./contact-ask.js";
import { isAddressOf, type PersonTarget, typedCluesOf } from "./contact-clues.js";
import type { RequestedLead } from "./contact-request.js";
import { unfinishedSearchOf } from "./contact-state.js";
import { answerWith } from "./contact-store.js";
import {
  generalInboxIn,
  isSiteOfMinor,
  isTheirSite,
  linkedInIn,
  peopleOn,
  personalEmailIn,
  readOwnSite,
  type SiteOwner,
} from "./own-site.js";
import { NO_DETAILS } from "./people.js";
import { fullNameIn } from "./proof.js";

export type OwnSiteStep = "bio" | "site";

interface AccountRead {
  account: XAccount | null;
  reached: OwnSiteStep;
}

interface StoredAccount {
  isOwn: boolean;
  person: Person | null;
}

interface DescribedOwner {
  owner: SiteOwner;
  site: string | null;
}

interface SiteFindings {
  email: string | null;
  inbox: string | null;
  isOfMinor: boolean;
  linkedinUrl: string | null;
  people: string[];
  siteUrl: string | null;
}

const NOTHING_ON_SITE: SiteFindings = {
  email: null,
  inbox: null,
  isOfMinor: false,
  linkedinUrl: null,
  people: [],
  siteUrl: null,
};

const { photoTimeoutMs, steps } = engineConstants.contactSearch;

export function handleOf(profileUrl: string): string {
  return profileUrl.slice(profileUrl.lastIndexOf("/") + 1);
}

async function storedAccountOf(
  { person }: RequestedLead,
  profileUrl: string,
): Promise<StoredAccount> {
  return person !== null && isAddressOf(person, profileUrl)
    ? { isOwn: true, person }
    : { isOwn: false, person: await repositories.person.findByProfileUrl(profileUrl) };
}

async function readAccount(
  lead: RequestedLead,
  target: PersonTarget,
  handle: string,
): Promise<AccountRead | null> {
  if (unfinishedSearchOf(lead, target)?.unfinishedAt === "account") {
    return { account: null, reached: "site" };
  }

  if (!hasUsableKey("SOCIALDATA_API_KEY")) {
    await reportMissingKey("SOCIALDATA_API_KEY");
    return { account: null, reached: "bio" };
  }

  const { timeoutMs } = steps.account;
  const mark = markStep(lead, target.hash, "account");
  const asked = await askOnce(lead, "account", mark, async (recordUsage) =>
    readableAnswer(async () => readXAccount(handle, timeoutMs, recordUsage), {
      leadId: lead.id,
      phase: "x_account",
    }),
  );

  if (asked === null) {
    return null;
  }

  const isTheirs = asked.answer?.handle.toLowerCase() === handle;
  return { account: isTheirs ? asked.answer : null, reached: "site" };
}

async function describedOwnerOf(
  lead: RequestedLead,
  { isOwn, person }: StoredAccount,
  { account, profileUrl }: { account: XAccount | null; profileUrl: string },
): Promise<DescribedOwner> {
  const topSignal = isOwn ? lead.topSignal : null;
  const resolve = shortLinkResolver(time.FIVE_SECONDS);
  const [bio, website] = await Promise.all([
    resolvedBio(account?.bio ?? person?.headline ?? topSignal?.authorHeadline, resolve),
    resolvedBio(account?.website, resolve),
  ]);
  const names = [account?.name, person?.name, topSignal?.authorName].map(personNameOf);
  const name =
    names.find((known) => fullNameIn(known) !== null) ??
    names.find(({ first }) => first !== null) ??
    personNameOf(null);
  const companies = [statedEmployer(bio), isOwn ? knownCompanyOf(lead).name : null];

  return {
    owner: {
      bio,
      companies: companies.filter((company) => company !== null),
      handle: handleOf(profileUrl),
      name,
      profileUrl,
    },
    site: siteInBio(website) ?? siteInBio(bio),
  };
}

async function findingsOn(
  { owner, site: domain }: DescribedOwner,
  { contactRejected }: RequestedLead,
): Promise<SiteFindings> {
  if (domain === null) {
    return NOTHING_ON_SITE;
  }

  const fullName = fullNameIn(owner.name);
  const site = await readOwnSite(domain, fullName === null ? [] : [fullName]);

  if (site === null) {
    return NOTHING_ON_SITE;
  }

  const isOfMinor = isSiteOfMinor(site);

  if (!isTheirSite(domain, site, owner)) {
    return { ...NOTHING_ON_SITE, isOfMinor };
  }

  return {
    email: personalEmailIn(site, owner),
    inbox: generalInboxIn(site),
    isOfMinor,
    linkedinUrl: linkedInIn(site, owner, (url) => contactRejected.includes(profileHash(url))),
    people: peopleOn(site),
    siteUrl: `https://${domain}/`,
  };
}

function siteDetailsOf(
  { siteEmail, siteUrl }: RequestedLead,
  found: SiteFindings,
  isLeftOut: boolean,
): Pick<Lead, "siteEmail" | "siteUrl"> {
  if (isLeftOut) {
    return { siteEmail: null, siteUrl: null };
  }

  return found.siteUrl === null
    ? { siteEmail, siteUrl }
    : { siteEmail: found.inbox, siteUrl: found.siteUrl };
}

async function storeName(person: Person | null, name: string | null): Promise<void> {
  if (person !== null && name !== null && fullNameIn(personNameOf(person.name)) === null) {
    await repositories.person.update(person.id, { name });
  }
}

async function storePhoto(person: Person | null, account: XAccount | null): Promise<void> {
  if (person?.avatarUrl === null) {
    await copyPhoto(person, [account?.avatarUrl], photoTimeoutMs);
  }
}

async function storeProof(person: Person, { email, linkedinUrl }: SiteFindings): Promise<Person> {
  const facts = { email: person.email ?? email, linkedinUrl: linkedinUrl ?? person.linkedinUrl };
  await repositories.person.update(person.id, facts);

  return { ...person, ...facts };
}

export async function searchOwnSite(
  lead: RequestedLead,
  target: PersonTarget,
  profileUrl: string,
): Promise<OwnSiteStep | "left_alone" | null> {
  const read = await readAccount(lead, target, handleOf(profileUrl));

  if (read === null) {
    return null;
  }

  const { account, reached } = read;
  const stored = await storedAccountOf(lead, profileUrl);
  const described = await describedOwnerOf(lead, stored, { account, profileUrl });
  const onSite = await findingsOn(described, lead);
  const name = fullNameIn(described.owner.name);
  const removed = await removedProfilesOf(onSite.people);

  if ([profileUrl, onSite.linkedinUrl].some((url) => url !== null && removed.has(url))) {
    await removePerson(profileUrl);
    return null;
  }

  const isLeftOut = onSite.isOfMinor || removed.size > 0;
  const findings = isLeftOut ? NOTHING_ON_SITE : onSite;
  const { email, linkedinUrl } = findings;
  const { contactRequestedAt, id } = lead;
  const isUnchanged = await repositories.lead.updateIfContactUnchanged(
    { ...typedCluesOf(lead), contactRequestedAt, id },
    siteDetailsOf(lead, onSite, isLeftOut),
  );

  if (!isUnchanged) {
    return null;
  }

  if (onSite.isOfMinor) {
    return "left_alone";
  }

  const known =
    stored.person === null ? null : await repositories.person.findById(stored.person.id);
  await storeName(known, name);
  await storePhoto(known, account);

  if (email === null && linkedinUrl === null) {
    return reached;
  }

  const person =
    known ??
    (await repositories.person.createIfMissing(profileUrl, {
      ...NO_DETAILS,
      enrichedAt: null,
      name,
      xUrl: profileUrl,
    }));
  const found = await storeProof(person, findings);
  const isShown =
    stored.isOwn || (await answerWith(lead, { address: null, hash: target.hash }, found));
  const isRemoved = await deleteIfRemoved(profileUrl);

  return isShown && !isRemoved ? reached : null;
}
