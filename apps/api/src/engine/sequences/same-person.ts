import {
  type LeadWithContext,
  type ReachableAddresses,
  repositories,
  SendingAccountKind,
} from "@huglead/db";
import { addressKey } from "../sending/mail-identity.js";
import { addressOf } from "./step-task.js";

interface OwnLead {
  leadId: string;
  organizationId: string;
}

interface PersonAddresses {
  emails: string[];
  links: string[];
}

export function addressesOf(lead: LeadWithContext): ReachableAddresses {
  const email = addressOf(lead, SendingAccountKind.email);

  return {
    emailAddress: email === null ? null : addressKey(email),
    profileAddress: addressOf(lead, SendingAccountKind.linkedin),
  };
}

function personAt(addresses: readonly (string | null)[]): PersonAddresses {
  const links = addresses.filter((address) => address !== null);
  return { emails: links.map(addressKey), links };
}

async function leadsAt(
  { emails, links }: PersonAddresses,
  leadIds: readonly string[],
  organizationId: string,
): Promise<string[]> {
  const leads = await repositories.lead.listByIds(leadIds, organizationId);

  return leads.flatMap((lead) => {
    const { emailAddress, profileAddress } = addressesOf(lead);
    const isTheirs =
      (emailAddress !== null && emails.includes(emailAddress)) ||
      (profileAddress !== null && links.includes(profileAddress));

    return isTheirs ? [lead.id] : [];
  });
}

export async function stopOtherLeadsOf(
  replied: OwnLead,
  usedAddresses: readonly string[],
): Promise<void> {
  const { leadId, organizationId } = replied;
  const own = await repositories.lead.listByIds([leadId], organizationId);
  const known = own.flatMap((lead) => Object.values(addressesOf(lead)));
  const person = personAt([...usedAddresses, ...known]);
  const others = await repositories.sequenceLead.listOfPerson(replied, person);

  await repositories.sequenceLead.stopLeads(
    await leadsAt(person, others, organizationId),
    new Date(),
  );
}

async function isApproachedElsewhere(own: OwnLead, known: ReachableAddresses): Promise<boolean> {
  const person = personAt(Object.values(known));
  const others = await repositories.sequenceLead.listApproachedOfPerson(own, person);

  return (await leadsAt(person, others, own.organizationId)).length > 0;
}

export async function stopReachedElsewhere(
  { id: leadId, organizationId }: LeadWithContext,
  person: ReachableAddresses,
): Promise<boolean> {
  const { sequenceLead } = repositories;

  if (await isApproachedElsewhere({ leadId, organizationId }, person)) {
    await sequenceLead.stopLeads([leadId], new Date());
    return true;
  }

  return sequenceLead.stopReachedElsewhere({ leadId, person }, new Date());
}
