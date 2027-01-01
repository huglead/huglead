import {
  type LeadWithContext,
  type ReachableAddresses,
  repositories,
  SendingAccountKind,
} from "@huglead/db";
import { addressKey } from "../sending/mail-identity.js";
import { addressOf } from "./step-task.js";

export function addressesOf(lead: LeadWithContext): ReachableAddresses {
  const email = addressOf(lead, SendingAccountKind.email);

  return {
    emailAddress: email === null ? null : addressKey(email),
    profileAddress: addressOf(lead, SendingAccountKind.linkedin),
  };
}

export async function stopOtherLeadsOf(
  replied: { leadId: string; organizationId: string },
  usedAddresses: readonly string[],
): Promise<void> {
  const { leadId, organizationId } = replied;
  const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);
  const known = lead === null ? [] : Object.values(addressesOf(lead));
  const links = [...usedAddresses, ...known.filter((address) => address !== null)];
  const emails = links.map(addressKey);
  const listed = await repositories.sequenceLead.listOfPerson(replied, { emails, links });
  const others = await repositories.lead.listByIds(listed, organizationId);
  const theirs = others.filter((other) => {
    const { emailAddress, profileAddress } = addressesOf(other);

    return (
      (emailAddress !== null && emails.includes(emailAddress)) ||
      (profileAddress !== null && links.includes(profileAddress))
    );
  });

  await repositories.sequenceLead.stopLeads(
    theirs.map(({ id }) => id),
    new Date(),
  );
}
