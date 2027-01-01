import {
  type LeadIdentity,
  type LeadWithContext,
  MessageChannel,
  type ReachedLead,
  repositories,
} from "@huglead/db";
import { isSequenceOnOrThrow } from "../../lib/feature-flags.js";
import { leadChannels } from "../drafting/channels.js";
import { profileAddressOf } from "./connections.js";
import { isSameAddress } from "./mail-identity.js";

interface Arrival {
  unipileAccountId: string;
  writtenAt: Date;
}

function isStillTheirs(
  lead: LeadWithContext,
  from: LeadIdentity,
  { personAddress }: ReachedLead,
): boolean {
  if ("personId" in from) {
    return personAddress !== null && profileAddressOf(lead) === personAddress;
  }

  return (
    "leadId" in from ||
    leadChannels(lead).some(
      ({ channel, sendTo }) =>
        channel === MessageChannel.email &&
        sendTo !== null &&
        isSameAddress(sendTo, from.emailAddress),
    )
  );
}

/**
 * The one rule for everything that arrives in an account and answers no text or invitation this
 * account sent: what people write to a member is private, so nobody may keep it unless this finds
 * its lead. It is only there to stop a sequence that would write on after an answer. So the
 * sequence has to go on for the lead, be the member's own and have its flag on, and one of its
 * steps has to have reached this very person before, who still is the lead. Rejects when the flag
 * can't be read, so that what arrived is brought again instead of lost.
 */
export async function reachedLeadOf(
  from: LeadIdentity,
  { unipileAccountId, writtenAt: writtenBefore }: Arrival,
): Promise<ReachedLead | null> {
  const leads = await repositories.sequenceLead.listReached(from, {
    unipileAccountId,
    writtenBefore,
  });
  const [last] = leads;

  if (last === undefined || !(await isSequenceOnOrThrow(last.userId))) {
    return null;
  }

  for (const reached of leads) {
    const { leadId, organizationId } = reached;
    const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);

    if (lead !== null && isStillTheirs(lead, from, reached)) {
      return reached;
    }
  }

  return null;
}
