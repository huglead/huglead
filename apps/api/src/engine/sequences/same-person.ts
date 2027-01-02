import {
  type LeadWithContext,
  type ReachablePerson,
  repositories,
  SendingAccountKind,
} from "@huglead/db";
import { linkedinMember } from "@huglead/shared/utils";
import { everyProfileOf, shownPersonOf } from "../lead-facts.js";
import { isReadableLinkedIn } from "../person.js";
import { profileAddressOf } from "../sending/connections.js";
import { addressKey } from "../sending/mail-identity.js";
import { addressOf } from "./step-task.js";

type KnownLead = Omit<ReachablePerson, "others">;

interface RepliedLead {
  leadId: string;
  organizationId: string;
}

function linkedinOf(lead: LeadWithContext): string | null {
  const { linkedinUrl } = shownPersonOf(lead);
  return linkedinUrl !== null && linkedinMember(linkedinUrl) !== null ? linkedinUrl : null;
}

function knownLeadOf(lead: LeadWithContext): KnownLead {
  const email = addressOf(lead, SendingAccountKind.email);
  const emailAddress = email === null ? null : addressKey(email);
  const profileAddress = profileAddressOf(lead) ?? linkedinOf(lead);
  const addresses = [emailAddress, profileAddress, ...everyProfileOf(lead)];

  return {
    addresses: [...new Set(addresses.filter((address) => address !== null))],
    emailAddress,
    leadId: lead.id,
    profileAddress,
  };
}

function areComparable(one: string | null, other: string | null): boolean {
  return one !== null && other !== null && isReadableLinkedIn(one) === isReadableLinkedIn(other);
}

function isSamePerson(one: KnownLead, other: KnownLead): boolean {
  const shared = one.addresses.filter((address) => other.addresses.includes(address));
  const areColleagues = areComparable(one.profileAddress, other.profileAddress);

  return shared.some((address) => address !== one.emailAddress || !areColleagues);
}

function personAt(addresses: readonly string[]) {
  return { emails: addresses.map(addressKey), links: addresses };
}

async function knownLeadsOf(ids: readonly string[], organizationId: string): Promise<KnownLead[]> {
  return (await repositories.lead.listByIds(ids, organizationId)).map(knownLeadOf);
}

export async function personOf(lead: LeadWithContext): Promise<ReachablePerson> {
  const { id: leadId, organizationId } = lead;
  const own = knownLeadOf(lead);
  const maybeReached = await repositories.sequenceLead.listMaybeReached(
    { leadId, organizationId },
    personAt(own.addresses),
  );
  const others = (await knownLeadsOf(maybeReached, organizationId)).filter((other) =>
    isSamePerson(own, other),
  );

  return { ...own, others };
}

export async function stopOtherLeadsOf(
  replied: RepliedLead,
  usedAddresses: readonly string[],
): Promise<void> {
  const { leadId, organizationId } = replied;
  const { sequenceLead } = repositories;
  const own = await knownLeadsOf([leadId], organizationId);
  const { emails, links } = personAt(usedAddresses);
  const used = new Set([...emails, ...links]);
  const listed = await sequenceLead.listOfPerson(
    replied,
    personAt([...usedAddresses, ...own.flatMap(({ addresses }) => addresses)]),
  );
  const others = (await knownLeadsOf(listed, organizationId)).filter(
    (other) =>
      other.addresses.some((address) => used.has(address)) ||
      own.some((lead) => isSamePerson(lead, other)),
  );

  await sequenceLead.stopLeads(
    others.map((other) => other.leadId),
    new Date(),
  );
}
