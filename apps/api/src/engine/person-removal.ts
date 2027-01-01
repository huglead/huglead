import { repositories } from "@huglead/db";
import {
  idsOf,
  type StoredPerson,
  type StoredRecords,
  type StoredUnderLink,
} from "./person-lookup.js";
import { addToRemovedList, deletePerson, type PersonRecords } from "./person.js";
import { forgetInSequences } from "./sequences/forget-person.js";

async function isUsedByOthers(
  { leadKeys, profileUrl }: StoredUnderLink,
  counted: ReadonlySet<string>,
): Promise<boolean> {
  const leads = await repositories.lead.listByProfileUrl(profileUrl, leadKeys);
  return leads.some(({ id }) => !counted.has(id));
}

async function deleteStoredUnder(
  link: StoredUnderLink,
  counted: ReadonlySet<string>,
): Promise<PersonRecords> {
  const { authors, employees, leadKeys, person, profileUrl } = link;
  const leads = await repositories.lead.deleteByProfileUrl(profileUrl, leadKeys, [...counted]);
  const signals = await repositories.signal.deleteByIds(authors.map(({ id }) => id));
  const places = await repositories.competitorEmployee.deleteByIds(employees.map(({ id }) => id));
  const isKept = person === null || (await isUsedByOthers(link, counted));
  const people = isKept ? 0 : await deletePerson(profileUrl);

  return { leads, people: places + people, signals };
}

export async function removeStoredPerson({
  addresses,
  rows,
  stored,
}: StoredPerson): Promise<StoredRecords> {
  const { personRemoval } = repositories;
  const [connectionIds, mentionIds, messageIds] = [
    idsOf(rows, "connection"),
    idsOf(rows, "mention"),
    idsOf(rows, "message"),
  ];
  await Promise.all(stored.map(async ({ profileUrl }) => addToRemovedList(profileUrl)));
  await forgetInSequences(addresses);
  await personRemoval.keepApproaches([...connectionIds, ...mentionIds, ...messageIds]);
  const typedEmails = await personRemoval.forgetTypedEmails(addresses, idsOf(rows, "typed_email"));
  const cleaned = await personRemoval.takeOutMentions(addresses, [...mentionIds, ...messageIds]);
  let texts = 0;

  for (const id of idsOf(rows, "text")) {
    texts += await personRemoval.forgetText(addresses, id);
  }

  const broughtBack = await personRemoval.bringBackOthers(addresses, messageIds);
  const messages = await personRemoval.deleteMessages(addresses, messageIds);
  const connections = await personRemoval.deleteConnections(addresses, connectionIds);
  const counted = new Set(stored.flatMap((link) => link.leads.map(({ id }) => id)));
  const deleted: PersonRecords = { leads: 0, people: 0, signals: 0 };

  for (const link of stored.toReversed()) {
    const { leads, people, signals } = await deleteStoredUnder(link, counted);
    deleted.leads += leads;
    deleted.people += people;
    deleted.signals += signals;
  }

  return {
    ...deleted,
    connections,
    mentions: cleaned.filter((id) => mentionIds.includes(id)).length,
    messages: broughtBack + messages,
    texts,
    typedEmails,
  };
}
