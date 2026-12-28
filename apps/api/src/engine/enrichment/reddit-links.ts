import { foundLeadStatuses, type LeadWithContext, type Person, repositories } from "@huglead/db";
import { xPersonUrl } from "@huglead/shared/utils";
import { engineConstants } from "../constants.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { NOTHING_TYPED } from "../lead-facts.js";
import { personNameOf } from "../person-name.js";
import {
  authorProfileUrlOf,
  canonicalProfileUrl,
  deleteIfRemoved,
  isLinkedInPerson,
  profileHash,
  removedProfilesOf,
} from "../person.js";
import { copyPhoto } from "../pictures.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import { askAboutAuthor, type AuthorWords, canAskAbout, mayUseAccount } from "./author-question.js";
import { isPageOfMinor, mustBeLeftAlone } from "./left-alone.js";
import { askForLinks } from "./links-ask.js";
import { isPage } from "./own-claims.js";
import { handleOf } from "./own-site-search.js";
import {
  isTheirSite,
  linkedInIn,
  peopleOn,
  personalEmailIn,
  readOwnSite,
  siteEmailIn,
  type SiteOwner,
} from "./own-site.js";
import { NO_DETAILS } from "./people.js";
import { fullNameIn } from "./proof.js";
import { type Proof, proofOf, type Published, publishedBy, sitesOfAccount } from "./same-person.js";
import { accountNamed, type SameUsernameAccount } from "./same-username.js";
import type { ReadSite } from "./site-reader.js";

interface RedditUser {
  published: Published;
  username: string;
  words: AuthorWords;
  xUrl: string | null;
}

interface OpenSite {
  domain: string;
  isOfMinor: boolean;
  site: ReadSite;
}

interface ProvenAccount {
  account: SameUsernameAccount;
  owner: SiteOwner;
  proof: Proof;
}

interface Findings {
  email: string | null;
  linkedinUrl: string | null;
  siteEmail: string | null;
  siteUrl: string | null;
}

const ONLY_DIGITS = /^\d+$/;
const NOTHING_FOUND: Findings = { email: null, linkedinUrl: null, siteEmail: null, siteUrl: null };

function xUrlOf(username: string, { contactRejected }: LeadWithContext): string | null {
  const url = ONLY_DIGITS.test(username) ? null : xPersonUrl(username);
  return url === null || contactRejected.includes(profileHash(url)) ? null : url;
}

// Null for somebody who has to be left alone, or who published nothing that could lead anywhere.
async function redditUserOf(lead: LeadWithContext): Promise<RedditUser | null> {
  const { id, person, personKey, topSignal } = lead;
  const grades = await repositories.signalGrade.listByLeadIds([id]);
  const signals = [topSignal, ...grades.map(({ signal }) => signal)]
    .filter((signal) => signal !== null)
    .filter((signal) => authorProfileUrlOf(signal) === personKey);
  const username = handleOf(personKey);
  const handles = signals.flatMap(({ authorHandle }) => authorHandle ?? []);
  const posts = [...new Set(signals.map(({ text }) => text))];
  const bios = [person?.headline, ...signals.map(({ authorHeadline }) => authorHeadline)].filter(
    (bio) => bio != null,
  );

  const words = { bios, posts };

  if (
    mustBeLeftAlone({ ...words, usernames: [username, ...handles] }) ||
    !canAskAbout(words, "question")
  ) {
    return null;
  }

  const published = publishedBy({ bios, posts, username });
  const xUrl = xUrlOf(username, lead);
  const canProveAccount = xUrl !== null && published.names.length + published.sites.length > 0;

  return canProveAccount || published.sites.some((site) => !isPage(site))
    ? { published, username, words, xUrl }
    : null;
}

// A page on a site says nothing about whose site it is, so nothing is read for it.
async function openFirstSite(
  sites: readonly string[],
  phrases: readonly string[],
): Promise<OpenSite | null> {
  const domain = sites.find((site) => !isPage(site));

  if (domain === undefined) {
    return null;
  }

  const site = await readOwnSite(domain, phrases);
  return site === null
    ? null
    : { domain, isOfMinor: site.texts.some((text) => isPageOfMinor(text)), site };
}

function linksTo(opened: OpenSite | null, profileUrl: string): Proof | null {
  const isLinked = opened?.site.links.some((link) => canonicalProfileUrl(link) === profileUrl);
  return opened !== null && isLinked === true ? { isSite: true, through: opened.domain } : null;
}

async function provenAccountOf(
  lead: LeadWithContext,
  { published, username, xUrl }: RedditUser,
  opened: OpenSite | null,
): Promise<ProvenAccount | null> {
  const account = xUrl === null ? null : await accountNamed(username, lead);

  if (xUrl === null || account === null) {
    return null;
  }

  const { bio, name } = account;
  const proof = linksTo(opened, xUrl) ?? proofOf(published, account, username);

  if (proof === null) {
    return null;
  }

  const companies = [statedEmployer(bio), proof.isSite ? null : proof.through];

  return {
    account,
    owner: {
      bio,
      companies: companies.filter((company) => company !== null),
      handle: username,
      name: personNameOf(name),
      profileUrl: xUrl,
    },
    proof,
  };
}

// Once a site proved the account, the details come from that site only: the others may be somebody else's.
async function siteOfAccount(
  { account, owner, proof }: ProvenAccount,
  { username }: RedditUser,
  opened: OpenSite | null,
): Promise<OpenSite | null> {
  if (opened !== null && (!proof.isSite || opened.domain === proof.through)) {
    return opened;
  }

  const fullName = fullNameIn(owner.name);

  return openFirstSite(
    proof.isSite ? [proof.through] : sitesOfAccount(account, username),
    fullName === null ? [] : [fullName],
  );
}

// The bio of the account may say what the posts don't, so it gets its own question.
async function isAccountUsable(
  lead: LeadWithContext,
  { account: { bio, name } }: ProvenAccount,
): Promise<boolean> {
  const words = { bios: [name, bio].filter((text) => text !== null), posts: [] };

  if (mustBeLeftAlone({ ...words, usernames: [] }) || !canAskAbout(words, "accountQuestion")) {
    return false;
  }

  const answer = await askForLinks(lead, "accountQuestion", async (recordUsage) =>
    mayUseAccount(words, recordUsage),
  );

  return answer === true;
}

function isShownFor(
  { domain, site }: OpenSite,
  { owner, proof }: ProvenAccount,
  { published }: RedditUser,
): boolean {
  return (proof.isSite && published.sites.includes(domain)) || isTheirSite(domain, site, owner);
}

function findingsOn(
  opened: OpenSite | null,
  owner: SiteOwner | null,
  { contactRejected }: LeadWithContext,
): Findings {
  if (opened === null) {
    return NOTHING_FOUND;
  }

  const { domain, site } = opened;
  const email = owner === null ? null : personalEmailIn(site, owner);
  const isRejected = (url: string): boolean => contactRejected.includes(profileHash(url));

  return {
    email,
    linkedinUrl:
      owner === null || peopleOn(site).filter(isLinkedInPerson).length !== 1
        ? null
        : linkedInIn(site, owner, isRejected),
    siteEmail: siteEmailIn(site, email),
    siteUrl: `https://${domain}/`,
  };
}

// Another lead may already show this account, and what is known there stays.
async function storeAccount(
  { account: { bio, name }, owner: { profileUrl } }: ProvenAccount,
  { email, linkedinUrl }: Findings,
): Promise<Person> {
  const facts = { email, headline: bio, linkedinUrl, name };
  const person = await repositories.person.createIfMissing(profileUrl, {
    ...NO_DETAILS,
    ...facts,
    enrichedAt: null,
    xUrl: profileUrl,
  });
  const known = {
    email: person.email ?? email,
    headline: person.headline ?? bio,
    linkedinUrl: person.linkedinUrl ?? linkedinUrl,
    name: person.name ?? name,
  };
  await repositories.person.update(person.id, known);

  return { ...person, ...known };
}

async function store(
  { id }: LeadWithContext,
  proven: ProvenAccount | null,
  findings: Findings,
): Promise<boolean> {
  const { siteEmail, siteUrl } = findings;
  const person = proven === null ? null : await storeAccount(proven, findings);
  const isSaved = await repositories.lead.updateIfContactUnchanged(
    { ...NOTHING_TYPED, contactPersonId: null, id, statuses: foundLeadStatuses },
    {
      contactFromSite: proven?.proof.through ?? null,
      contactPersonId: person?.id ?? null,
      siteEmail,
      siteUrl,
    },
  );

  if (isSaved && proven !== null && person?.avatarUrl === null) {
    await copyPhoto(person, [proven.account.avatarUrl], engineConstants.pictures.timeoutMs);
  }

  return isSaved;
}

export async function checkRedditLinks(leadId: string): Promise<void> {
  const lead = await repositories.lead.findById(leadId);
  const found = lead === null ? null : await redditUserOf(lead);

  if (lead === null || found === null) {
    return;
  }

  const addresses = [lead.personKey, found.xUrl].filter((url) => url !== null);

  if ((await removedProfilesOf(addresses)).size > 0) {
    return;
  }

  // The rules above only find what may be their own. Without a clear answer nothing is opened or asked.
  const own = await askForLinks(lead, "question", async (recordUsage) =>
    askAboutAuthor(found.words, found.published, recordUsage),
  );

  if (own === null) {
    return;
  }

  const user = { ...found, published: own };
  const published = await openFirstSite(user.published.sites, []);

  if (published?.isOfMinor === true) {
    return;
  }

  const proven = await provenAccountOf(lead, user, published);

  if (proven !== null && !(await isAccountUsable(lead, proven))) {
    return;
  }

  const read = proven === null ? published : await siteOfAccount(proven, user, published);

  if (read?.isOfMinor === true) {
    return;
  }

  const people = [published, read].flatMap((opened) =>
    opened === null ? [] : peopleOn(opened.site),
  );

  if ((await removedProfilesOf([...addresses, ...people])).size > 0) {
    return;
  }

  const isShown = read !== null && (proven === null || isShownFor(read, proven, user));
  const findings = findingsOn(isShown ? read : null, proven?.owner ?? null, lead);

  if (proven === null && findings.siteEmail === null) {
    return;
  }

  if (await store(lead, proven, findings)) {
    // A removal may have come in since the check above.
    for (const url of [...addresses, findings.linkedinUrl].filter((known) => known !== null)) {
      await deleteIfRemoved(url);
    }

    await refreshLeadKeys(leadId);
  }
}
