import { type HandleAuthor, repositories, type Signal, SignalSource } from "@huglead/db";
import { hostWithoutWww, isOnDomain } from "@huglead/shared/utils";
import { createHash } from "node:crypto";
import { deleteEveryPhoto } from "./person-photos.js";
import { forgetInSequences } from "./sequences/forget-person.js";
import { parseWebUrl } from "./web-url.js";

const LINKEDIN_HOST = "linkedin.com";
const REDDIT_HOST = "reddit.com";
const X_HOST = "x.com";
const LINKEDIN_MEMBER_PATH = /^[Ii][Nn]\/AC[ow]AA/;
const LINKEDIN_MEMBER_ID = /^(?:urn:li:\w+:)?(AC[ow]AA[\w-]+)$/;

const HOST_ALIASES: ReadonlyMap<string, string> = new Map([
  ["twitter.com", X_HOST],
  ["mobile.twitter.com", X_HOST],
  ["old.reddit.com", REDDIT_HOST],
  ["new.reddit.com", REDDIT_HOST],
  ["m.reddit.com", REDDIT_HOST],
]);

const PROFILE_PATH_SEGMENTS: ReadonlyMap<string, number> = new Map([
  [LINKEDIN_HOST, 2],
  [REDDIT_HOST, 2],
  [X_HOST, 1],
]);

const X_HANDLE = /^@*(\w{1,15})$/;
const X_HANDLE_MARKS = /^(?:@|%40)+/i;
const X_HASH_PATH = /^#!\/+([^/?]+)/;

const ESCAPED_NON_ASCII = /(?:%[89a-f][\da-f])+/gi;
const NON_ASCII = /\P{ASCII}+/gu;
const PERSON_PROFILE = /^https:\/\/(?:linkedin\.com\/in|x\.com)\/[^/]+$/;
const LINKEDIN_PERSON = /^https:\/\/linkedin\.com\/in\/([^/]+)$/;
const LINKEDIN_MEMBER = /^https:\/\/linkedin\.com\/in\/(AC[ow]AA[\w-]+)$/;
const REDDIT_PERSON = /^https:\/\/reddit\.com\/user\/[^/]+$/;
const COMPANY_KEY = /^(?:company:|https:\/\/linkedin\.com\/(?!in(?:\/|$)))./;

type AuthorFields = Pick<Signal, "authorHandle" | "authorProfileUrl" | "source">;

interface LinkedAuthor extends AuthorFields {
  authorMemberUrl?: string | null;
}

interface StoredByHandle {
  authors: HandleAuthor[];
  leadKeys: string[];
}

export interface PersonRecords {
  leads: number;
  people: number;
  signals: number;
}

function profileHost(url: URL): string {
  const host = hostWithoutWww(url);
  return isOnDomain(host, LINKEDIN_HOST) ? LINKEDIN_HOST : (HOST_ALIASES.get(host) ?? host);
}

export function decodedUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function lowerCased(segment: string): string {
  return segment
    .replace(ESCAPED_NON_ASCII, (escaped) => decodedUrl(escaped))
    .toLowerCase()
    .replace(NON_ASCII, (letters) => encodeURIComponent(letters).toLowerCase());
}

function xHandleIn({ hash, searchParams }: URL, page: string): string | null {
  const named = page === "" ? X_HASH_PATH.exec(hash)?.[1] : searchParams.get("screen_name");
  return page === "" || page === "intent" ? (X_HANDLE.exec(named ?? "")?.[1] ?? null) : null;
}

function segmentsOf(host: string, url: URL): string[] {
  const path = url.pathname.split("/").filter((segment) => segment !== "");

  if (host !== X_HOST) {
    return path;
  }

  const [page = "", ...rest] = path;
  const handle = xHandleIn(url, page.toLowerCase()) ?? page.replace(X_HANDLE_MARKS, "");

  return [handle, ...rest].filter((segment) => segment !== "");
}

export function canonicalProfileUrl(url: string): string | null {
  const parsed = parseWebUrl(url);

  if (parsed === null) {
    return null;
  }

  const host = profileHost(parsed);
  const segmentCount = PROFILE_PATH_SEGMENTS.get(host);

  if (segmentCount === undefined) {
    return `https://${host}${parsed.pathname.replace(/(?<!\/)\/+$/, "")}`;
  }

  const path = segmentsOf(host, parsed);
  const isMember = host === LINKEDIN_HOST && LINKEDIN_MEMBER_PATH.test(path.join("/"));
  const segments = path
    .slice(0, segmentCount)
    .map((segment, index) => (isMember && index === 1 ? segment : lowerCased(segment)));

  if (host === REDDIT_HOST && segments[0] === "u") {
    segments[0] = "user";
  }

  return [`https://${host}`, ...segments].join("/");
}

export function xProfileUrl(handle: string | null): string | null {
  return handle === null ? null : `https://x.com/${handle.toLowerCase()}`;
}

export function linkedInMemberUrl(identity: string): string | null {
  const memberId = LINKEDIN_MEMBER_ID.exec(identity)?.[1];
  return memberId === undefined ? null : `https://${LINKEDIN_HOST}/in/${memberId}`;
}

export function profileHash(canonicalUrl: string): string {
  return createHash("sha256").update(canonicalUrl).digest("hex");
}

export function plainHandle(authorHandle: string): string {
  return authorHandle.replace(/^@/, "");
}

export function authorProfileUrlOf({
  authorHandle,
  authorProfileUrl,
  source,
}: AuthorFields): string | null {
  const profileUrl = authorProfileUrl === null ? null : canonicalProfileUrl(authorProfileUrl);

  if (profileUrl !== null || source !== SignalSource.linkedin || authorHandle === null) {
    return profileUrl;
  }

  const handleUrl = canonicalProfileUrl(
    `https://www.linkedin.com/in/${encodeURIComponent(decodedUrl(plainHandle(authorHandle)))}`,
  );
  return handleUrl !== null && LINKEDIN_PERSON.test(handleUrl) ? handleUrl : null;
}

export function personKey(signal: Pick<Signal, "companyDomain" | "id"> & AuthorFields): string {
  const { authorHandle, companyDomain, id, source } = signal;
  const profileUrl = authorProfileUrlOf(signal);

  if (profileUrl !== null) {
    return profileUrl;
  }

  const handle = plainHandle(authorHandle ?? "").toLowerCase();

  if (handle) {
    return `${source}:${handle}`;
  }

  return companyDomain ? `company:${companyDomain}` : `signal:${id}`;
}

export function isPersonProfile(canonicalUrl: string): boolean {
  return PERSON_PROFILE.test(canonicalUrl);
}

export function isLinkedInPerson(canonicalUrl: string): boolean {
  return LINKEDIN_PERSON.test(canonicalUrl);
}

export function linkedInMemberIdOf(canonicalUrl: string): string | null {
  return LINKEDIN_MEMBER.exec(canonicalUrl)?.[1] ?? null;
}

export function isReadableLinkedIn(canonicalUrl: string): boolean {
  return isLinkedInPerson(canonicalUrl) && linkedInMemberIdOf(canonicalUrl) === null;
}

export function isRedditPerson(canonicalUrl: string): boolean {
  return REDDIT_PERSON.test(canonicalUrl);
}

export function isXPerson(canonicalUrl: string): boolean {
  return isPersonProfile(canonicalUrl) && !isLinkedInPerson(canonicalUrl);
}

export function isCompanyKey(key: string): boolean {
  return COMPANY_KEY.test(key);
}

export async function removedProfilesOf(profileUrls: readonly string[]): Promise<Set<string>> {
  const urls = [...new Set(profileUrls)];
  const removed = await repositories.removedPerson.findExisting(urls.map(profileHash));

  return new Set(urls.filter((url) => removed.has(profileHash(url))));
}

function authorLinksOf(author: LinkedAuthor): string[] {
  return [authorProfileUrlOf(author), author.authorMemberUrl ?? null].filter((url) => url !== null);
}

export async function storedByHandle(canonicalUrl: string): Promise<StoredByHandle> {
  const handle = LINKEDIN_PERSON.exec(canonicalUrl)?.[1];

  if (handle === undefined) {
    return { authors: [], leadKeys: [] };
  }

  const profile = decodedUrl(canonicalUrl);
  const unlinked = await repositories.signal.listAuthorsWithoutLink(SignalSource.linkedin);
  const authors = unlinked.filter(
    (author) => decodedUrl(authorProfileUrlOf(author) ?? "") === profile,
  );
  const handles = [
    handle,
    decodedUrl(handle),
    ...authors.map(({ authorHandle }) => plainHandle(authorHandle)),
  ];

  return {
    authors,
    leadKeys: [...new Set(handles.map((form) => `${SignalSource.linkedin}:${form.toLowerCase()}`))],
  };
}

export async function connectedProfilesOf(canonicalUrl: string): Promise<string[]> {
  const known = await repositories.signal.listConnectedProfileUrls(canonicalUrl);
  const employees = await repositories.competitorEmployee.listByAddresses(known);
  const listed = employees
    .flatMap(({ memberUrl, profileUrl, searchUrl }) => [memberUrl, profileUrl, searchUrl])
    .filter((url) => url !== null)
    .filter((url) => !known.includes(url));
  const further = await Promise.all(
    [...new Set(listed)].map(async (url) => repositories.signal.listConnectedProfileUrls(url)),
  );

  return [...new Set([...known, ...further.flat()])];
}

export async function deletePerson(profileUrl: string): Promise<number> {
  const stored = await repositories.person.listByProfileUrls([profileUrl]);
  await Promise.all(stored.map(deleteEveryPhoto));
  const deleted = await repositories.person.deleteByProfileUrl(profileUrl);
  await Promise.all(deleted.map(deleteEveryPhoto));

  return deleted.length;
}

export async function addToRemovedList(canonicalUrl: string): Promise<void> {
  await repositories.removedPerson.add(profileHash(canonicalUrl));
  const memberId = linkedInMemberIdOf(canonicalUrl);
  await forgetInSequences({
    emails: [],
    links: [canonicalUrl],
    memberIds: memberId === null ? [] : [memberId],
  });
}

export async function removePerson(profileUrl: string): Promise<PersonRecords> {
  const canonicalUrl = canonicalProfileUrl(profileUrl);

  if (canonicalUrl === null) {
    throw new Error("A person can only be removed by an http or https profile URL");
  }

  await addToRemovedList(canonicalUrl);
  const links = await connectedProfilesOf(canonicalUrl);
  await Promise.all(links.filter((link) => link !== canonicalUrl).map(addToRemovedList));
  const deleted: PersonRecords = { leads: 0, people: 0, signals: 0 };

  for (const link of links) {
    const { authors, leadKeys } = await storedByHandle(link);
    deleted.leads += await repositories.lead.deleteByProfileUrl(link, leadKeys);
    deleted.people += await deletePerson(link);
    deleted.signals += await repositories.signal.deleteByIds(authors.map(({ id }) => id));
  }

  deleted.signals += await repositories.signal.deleteByAuthorProfileUrls(links);
  deleted.people += await repositories.competitorEmployee.deleteByAddresses(links);
  return deleted;
}

export async function deleteIfRemoved(profileUrl: string): Promise<boolean> {
  const isRemoved = (await removedProfilesOf([profileUrl])).size > 0;

  if (isRemoved) {
    await removePerson(profileUrl);
  }

  return isRemoved;
}

export async function removedAddressesOf(people: readonly string[][]): Promise<Set<string>> {
  const removed = await removedProfilesOf(people.flat());
  const links = new Set(people.filter((person) => person.some((link) => removed.has(link))).flat());

  for (const link of links) {
    if (!removed.has(link)) {
      await removePerson(link);
    }
  }

  return links;
}

export async function removedAuthorsOf(signals: readonly LinkedAuthor[]): Promise<Set<string>> {
  return removedAddressesOf(signals.map(authorLinksOf));
}
