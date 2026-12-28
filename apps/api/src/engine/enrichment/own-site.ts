import {
  canonicalProfileUrl,
  decodedUrl,
  isPersonProfile,
  isReadableLinkedIn,
  isRedditPerson,
} from "../person.js";
import { isPageOfMinor } from "./left-alone.js";
import { plainTerms } from "./plain-terms.js";
import {
  claims,
  fullNameIn,
  isBareName,
  isSameName,
  isTitledAfter,
  isWholeName,
  type KnownPerson,
  siteNameOf,
} from "./proof.js";
import { type ReadSite, readSite } from "./site-reader.js";

export interface SiteOwner extends KnownPerson {
  bio: string | null;
  companies: readonly string[];
  profileUrl: string;
}

const MAX_PEOPLE = 500;
const DIGITS = /\d+/g;
const PROFILE_ID = /-(?=[a-z]*\d)[a-z\d]+$/i;

const GENERAL_INBOXES = [
  "hello",
  "hi",
  "hey",
  "hola",
  "bonjour",
  "contact",
  "contacto",
  "kontakt",
  "info",
  "team",
  "mail",
  "email",
  "office",
  "sales",
  "support",
  "help",
  "admin",
  "enquiries",
  "inquiries",
  "us",
];

export function isTheirSite(
  domain: string,
  { links, shown, title }: ReadSite,
  { bio, companies, name, profileUrl }: SiteOwner,
): boolean {
  const fullName = fullNameIn(name);
  const siteName = siteNameOf(domain);

  return (
    links.some((link) => canonicalProfileUrl(link) === profileUrl) ||
    (fullName !== null && shown.has(fullName)) ||
    isSameName(siteName, companies) ||
    isTitledAfter(title, companies) ||
    (siteName !== null && claims(bio, [siteName]))
  );
}

function mailboxOf(email: string): string {
  const [mailbox = ""] = email.slice(0, email.lastIndexOf("@")).split("+");
  return mailbox;
}

function inboxWords(email: string): string[] {
  return plainTerms(mailboxOf(email).replace(DIGITS, " "));
}

export function personalEmailIn({ emails }: ReadSite, owner: SiteOwner): string | null {
  const personal = emails.filter(
    (email) => !inboxWords(email).some((word) => GENERAL_INBOXES.includes(word)),
  );

  return (
    personal.find((email) => isWholeName(mailboxOf(email), owner)) ??
    personal.find((email) => isBareName(mailboxOf(email), owner)) ??
    null
  );
}

export function generalInboxIn({ emails }: ReadSite): string | null {
  const found = emails
    .map((email) => ({ email, words: inboxWords(email) }))
    .filter(
      ({ words }) => words.length > 0 && words.every((word) => GENERAL_INBOXES.includes(word)),
    )
    .map(({ email, words: [first] }) => ({
      email,
      rank: GENERAL_INBOXES.findIndex((inbox) => inbox === first),
    }))
    .toSorted((left, right) => left.rank - right.rank);

  return found[0]?.email ?? null;
}

export function siteEmailIn(site: ReadSite, personalEmail: string | null): string | null {
  const [only = null, ...others] = site.emails;
  const isOnlyAddress = others.length === 0 && personalEmail === null;

  return generalInboxIn(site) ?? (isOnlyAddress ? only : null);
}

function isTheirProfile(profileUrl: string, owner: SiteOwner): boolean {
  const slug = profileUrl.slice(profileUrl.lastIndexOf("/") + 1);
  const shown = decodedUrl(slug).replace(PROFILE_ID, "");

  return isWholeName(shown, owner) || (owner.name.last === null && isBareName(shown, owner));
}

export function linkedInIn(
  { links }: ReadSite,
  owner: SiteOwner,
  isExcluded: (profileUrl: string) => boolean,
): string | null {
  const profiles = links
    .map(canonicalProfileUrl)
    .filter((url) => url !== null)
    .filter(isReadableLinkedIn);
  const [profile, ...others] = [...new Set(profiles)].filter(
    (url) => !isExcluded(url) && isTheirProfile(url, owner),
  );

  return profile === undefined || others.length > 0 ? null : profile;
}

export function peopleOn({ links }: ReadSite): string[] {
  const profiles = links.map(canonicalProfileUrl).filter((url) => url !== null);
  return [...new Set(profiles.filter((url) => isPersonProfile(url) || isRedditPerson(url)))];
}

export function isSiteOfMinor({ texts }: ReadSite): boolean {
  return texts.some((text) => isPageOfMinor(text));
}

export async function readOwnSite(
  domain: string,
  phrases: readonly string[],
): Promise<ReadSite | null> {
  const site = await readSite(domain, phrases);
  return site === null || peopleOn(site).length > MAX_PEOPLE ? null : site;
}
