import {
  type Lead,
  type Person,
  type PersonAddresses,
  type PersonRow,
  repositories,
  type StoredAuthor,
  type StoredEmployee,
} from "@huglead/db";
import {
  authorProfileUrlOf,
  canonicalProfileUrl,
  connectedProfilesOf,
  decodedUrl,
  isCompanyKey,
  isLinkedInPerson,
  linkedInMemberIdOf,
  linkedInMemberUrl,
  type PersonRecords,
  removedProfilesOf,
  storedByHandle,
} from "./person.js";
import { addressKey } from "./sending/mail-identity.js";

export type ConfirmProfileUrl = (profileUrl: string) => Promise<boolean>;

export type GivenAddresses = Pick<PersonAddresses, "emails" | "links">;

export interface StoredRecords extends PersonRecords {
  connections: number;
  mentions: number;
  messages: number;
  texts: number;
  typedEmails: number;
}

export interface StoredPerson {
  addresses: PersonAddresses;
  beside: string[];
  isRemoved: boolean;
  linkedProfiles: string[];
  names: string[];
  records: StoredRecords;
  rows: PersonRow[];
  sameNameProfiles: string[];
  stored: StoredUnderLink[];
  typedBeside: string[];
}

export interface StoredUnderLink {
  authors: StoredAuthor[];
  employees: StoredEmployee[];
  leadKeys: string[];
  leads: Array<Pick<Lead, "id">>;
  person: Person | null;
  profileUrl: string;
}

const LINKEDIN_PROFILE =
  /^https:\/\/linkedin\.com\/in\/(?!me$)(?:[\p{L}\p{M}\p{N}\p{So}\p{Pd}\p{Emoji_Modifier}_]|[\u2019\u200D](?=[\p{L}\p{So}]))+$/u;
const ESCAPED_COMMA = "%2c";
const ESCAPED_ASCII = /%[0-7]/;
const REDDIT_PROFILE = /^https:\/\/reddit\.com\/user\/(?!me$)[\w-]+$/;
const X_PROFILE =
  /^https:\/\/x\.com\/(?!(?:compose|explore|hashtag|home|i|intent|login|messages|notifications|search|settings|share|signup)$)\w+$/;

function namesLinkedInProfile(canonicalUrl: string): boolean {
  const url = canonicalUrl.replaceAll(ESCAPED_COMMA, "-");
  return !ESCAPED_ASCII.test(url) && LINKEDIN_PROFILE.test(decodedUrl(url));
}

function namesProfile(canonicalUrl: string): boolean {
  return (
    X_PROFILE.test(canonicalUrl) ||
    REDDIT_PROFILE.test(canonicalUrl) ||
    namesLinkedInProfile(canonicalUrl)
  );
}

async function profilesNamed(name: string): Promise<string[]> {
  const [authors, people] = await Promise.all([
    repositories.signal.listAuthorsByName(name),
    repositories.person.listProfileUrlsByName(name),
  ]);

  return [...authors.map(authorProfileUrlOf).filter((url) => url !== null), ...people];
}

async function storedUnder(profileUrl: string): Promise<StoredUnderLink> {
  const { authors: handleAuthors, leadKeys } = await storedByHandle(profileUrl);
  const [employees, leads, linkedAuthors, person] = await Promise.all([
    repositories.competitorEmployee.listByAddresses([profileUrl]),
    repositories.lead.listByProfileUrl(profileUrl, leadKeys),
    repositories.signal.listAuthorsByProfileUrl(profileUrl),
    repositories.person.findByProfileUrl(profileUrl),
  ]);

  return {
    authors: [...linkedAuthors, ...handleAuthors],
    employees,
    leadKeys,
    leads,
    person,
    profileUrl,
  };
}

async function storedUnderEach(profileUrls: readonly string[]): Promise<StoredUnderLink[]> {
  const stored = await Promise.all(profileUrls.map(storedUnder));
  const seen = new Set<string>();

  function takeNew<T extends { id: string }>(rows: readonly T[]): T[] {
    return rows.filter(({ id }) => {
      const isNew = !seen.has(id);
      seen.add(id);
      return isNew;
    });
  }

  return stored.map((link) => ({
    ...link,
    authors: takeNew(link.authors),
    employees: takeNew(link.employees),
    leads: takeNew(link.leads),
  }));
}

function shownAddress(address: string): string {
  return linkedInMemberUrl(address) ?? canonicalProfileUrl(address) ?? addressKey(address);
}

export function idsOf(rows: readonly PersonRow[], kind: PersonRow["kind"]): string[] {
  return [...new Set(rows.filter((row) => row.kind === kind).map(({ id }) => id))];
}

export async function findStoredPerson(
  { emails, links }: GivenAddresses,
  typedName: string,
): Promise<StoredPerson> {
  const memberIds = links.map(linkedInMemberIdOf).filter((id) => id !== null);
  const addresses = { emails, links, memberIds };
  const [connected, removed] = await Promise.all([
    Promise.all(links.map(connectedProfilesOf)),
    removedProfilesOf(links),
  ]);
  const profiles = [...new Set(connected.flat())];
  const stored = await storedUnderEach(profiles);
  const [authors, employees, leads] = [
    stored.flatMap((link) => link.authors),
    stored.flatMap((link) => link.employees),
    stored.flatMap((link) => link.leads),
  ];
  const people = stored.map(({ person }) => person).filter((person) => person !== null);
  const ownLeads = leads.map(({ id }) => id);
  const found = await repositories.personRemoval.list(addresses, ownLeads);
  const rows = found.filter(({ leadId }) => leadId === null || !ownLeads.includes(leadId));
  const storedNames = [
    ...[...people, ...employees].map(({ name }) => name),
    ...authors.map(({ authorName }) => authorName),
  ].filter((name) => name !== null);
  const names = [...new Set(storedNames)];
  const known = [...emails, ...profiles, ...stored.flatMap(({ leadKeys }) => leadKeys)];
  const besideThem = [
    ...people.map(({ email }) => email),
    ...employees.flatMap(({ memberUrl, profileUrl, searchUrl }) => [
      memberUrl,
      profileUrl,
      searchUrl,
    ]),
    ...found.flatMap((row) => row.addresses),
  ]
    .filter((address) => address !== null)
    .filter((address) => !isCompanyKey(address) && !address.startsWith("signal:"))
    .map(shownAddress);
  const beside = new Set(besideThem.filter((address) => !known.includes(address)));
  const sameName = await Promise.all((typedName ? [typedName] : names).map(profilesNamed));

  return {
    addresses,
    beside: [...beside].toSorted(),
    isRemoved: removed.size === links.length,
    linkedProfiles: profiles.filter((url) => !links.includes(url)).toSorted(),
    names,
    records: {
      connections: idsOf(rows, "connection").length,
      leads: leads.length,
      mentions: idsOf(rows, "mention").length,
      messages: idsOf(rows, "message").length,
      people: people.length + employees.length,
      signals: authors.length,
      texts: idsOf(rows, "text").length,
      typedEmails: idsOf(rows, "typed_email").length,
    },
    rows,
    sameNameProfiles: [...new Set(sameName.flat())]
      .filter((url) => !profiles.includes(url) && !beside.has(url))
      .toSorted(),
    stored,
    typedBeside: rows
      .filter(({ kind, typed }) => kind === "typed_email" && typed.length > 0)
      .map(({ typed }) => typed.join(", ")),
  };
}

async function isKnown(profileUrl: string): Promise<boolean> {
  const { isRemoved, records } = await findStoredPerson({ emails: [], links: [profileUrl] }, "");
  return isRemoved || Object.values(records).some((count) => count > 0);
}

export async function removableProfileUrl(
  link: string,
  confirm?: ConfirmProfileUrl,
): Promise<string | null> {
  const canonicalUrl = canonicalProfileUrl(link);

  if (canonicalUrl === null || namesProfile(canonicalUrl)) {
    return canonicalUrl;
  }

  if (!isLinkedInPerson(canonicalUrl)) {
    return null;
  }

  const isMeant = (await isKnown(canonicalUrl)) || (await confirm?.(canonicalUrl)) === true;
  return isMeant ? canonicalUrl : null;
}
