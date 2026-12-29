import {
  type AccountAtUnipile,
  type ConnectionRead,
  type LeadConnection,
  LeadMessageState,
  LeadRelation,
  type LeadWithContext,
  MessageChannel,
  repositories,
} from "@huglead/db";
import { limits, time } from "@huglead/shared/constants";
import { linkedinMember } from "@huglead/shared/utils";
import { claimPlaces, type PlaceLimit, releasePlaces } from "../../lib/claim-places.js";
import { leadChannels } from "../drafting/channels.js";
import { shownAddressOf } from "../lead-links.js";
import { type LinkedinPerson, readPerson } from "../vendors/unipile-linkedin-people.js";
import type { SendingFrom } from "./message-sender.js";

const KEPT_MS = time.ONE_DAY;
const KEPT_WHILE_ASKED_MS = time.FIFTEEN_SECONDS;
const KEPT_WHILE_REQUESTED_MS = 6 * time.ONE_HOUR;
const MAX_READS_WHILE_ASKED_PER_DAY = 5;

const NEVER_SENT: ReadonlySet<LeadMessageState> = new Set([
  LeadMessageState.failed,
  LeadMessageState.not_found,
]);

type LeadProfile = Pick<ConnectionRead, "address" | "leadId" | "organizationId">;

interface ReadPerson extends LinkedinPerson {
  read: ConnectionRead;
}

export function profileAddressOf(lead: LeadWithContext): string | null {
  const direct = leadChannels(lead).find(({ channel }) => channel === MessageChannel.direct);
  const address = direct === undefined ? null : shownAddressOf(direct);

  return address !== null && linkedinMember(address) !== null ? address : null;
}

function newRead(
  { id: sendingAccountId }: SendingFrom,
  { address, leadId, organizationId }: LeadProfile,
): ConnectionRead {
  return {
    address,
    id: crypto.randomUUID(),
    leadId,
    organizationId,
    readAt: new Date(),
    sendingAccountId,
  };
}

function keptMsOf({ relation }: LeadConnection): number {
  switch (relation) {
    case LeadRelation.asked:
      return KEPT_WHILE_ASKED_MS;
    case LeadRelation.requested:
      return KEPT_WHILE_REQUESTED_MS;
    default:
      return KEPT_MS;
  }
}

function isDue(before: LeadConnection, { address, readAt }: ConnectionRead): boolean {
  return (
    before.address !== address || readAt.getTime() - before.readAt.getTime() >= keptMsOf(before)
  );
}

async function hasAsked(read: ConnectionRead): Promise<boolean> {
  const request = await repositories.leadMessage.findRequest(read);

  return (
    request !== null &&
    request.personId !== null &&
    request.sendTo === read.address &&
    !NEVER_SENT.has(request.state)
  );
}

async function acceptedAtOf(
  read: ConnectionRead,
  { relation }: LinkedinPerson,
): Promise<Date | null> {
  if (relation !== LeadRelation.connected) {
    return null;
  }

  const before = await repositories.leadConnection.find(read);
  const isAccepted =
    before?.relation === LeadRelation.requested ||
    (before?.relation !== LeadRelation.connected && (await hasAsked(read)));

  return before?.acceptedAt ?? (isAccepted ? read.readAt : null);
}

async function readAndSave(
  { unipileAccountId }: SendingFrom,
  read: ConnectionRead,
): Promise<ReadPerson> {
  const member = linkedinMember(read.address);

  if (member === null) {
    throw new Error("Only a member's LinkedIn profile can be read");
  }

  const person = await readPerson(unipileAccountId, member);
  await repositories.leadConnection.saveFound(read, {
    ...person,
    acceptedAt: await acceptedAtOf(read, person),
  });

  return { ...person, read };
}

export async function readConnection(
  account: SendingFrom,
  profile: LeadProfile,
): Promise<ReadPerson> {
  const { leadConnection } = repositories;
  const read = newRead(account, profile);
  await leadConnection.claimRead(read, await leadConnection.find(read));

  return readAndSave(account, read);
}

function readLimits(
  { id, providerUserId }: AccountAtUnipile,
  { leadId }: LeadProfile,
  isWaiting: boolean,
): PlaceLimit[] {
  const owner = providerUserId ?? id;
  const lifetimeMs = time.ONE_DAY;
  const ofAccount = {
    count: limits.MAX_LINKEDIN_PROFILES_PER_DAY,
    key: `sending:profile:${owner}`,
    lifetimeMs,
  };
  const ofLead = {
    count: MAX_READS_WHILE_ASKED_PER_DAY,
    key: `sending:profile-asked:${owner}:${leadId}`,
    lifetimeMs,
  };

  return isWaiting ? [ofLead, ofAccount] : [ofAccount];
}

export async function readConnectionWhenDue(
  account: AccountAtUnipile,
  profile: LeadProfile,
): Promise<void> {
  const { leadConnection } = repositories;
  const read = newRead(account, profile);
  const before = await leadConnection.find(read);

  if (before !== null && !isDue(before, read)) {
    return;
  }

  const isWaiting = before?.relation === LeadRelation.asked && before.address === read.address;
  const places = await claimPlaces(readLimits(account, profile, isWaiting), { id: read.id });

  if (places === null) {
    if (isWaiting) {
      await leadConnection.saveFound(before, { ...before, relation: null });
    }

    return;
  }

  if (await leadConnection.claimRead(read, before)) {
    await readAndSave(account, read);
  } else {
    await releasePlaces(places);
  }
}
