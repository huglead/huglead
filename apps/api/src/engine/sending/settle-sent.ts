import {
  LeadMessageKind,
  LeadStatus,
  type OutgoingMessage,
  repositories,
  type SentFacts,
} from "@huglead/db";
import { recordOutcome, undoOutcome } from "../outcomes.js";
import { reportFailure } from "../report-failure.js";

export async function takeBackSent({
  channel,
  leadId,
  organizationId,
  text,
}: OutgoingMessage): Promise<void> {
  const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);
  const isContactedByIt =
    lead?.status === LeadStatus.contacted && lead.sentChannel === channel && lead.sentText === text;

  if (isContactedByIt) {
    await undoOutcome(organizationId, leadId, "contacted");
  }
}

export async function recordSent(message: OutgoingMessage): Promise<void> {
  const { channel, leadId, organizationId, text } = message;
  await recordOutcome(organizationId, {
    channel,
    leadId,
    outcome: "contacted",
    sentText: text,
  });

  if (!(await repositories.leadMessage.markRecorded(message, new Date()))) {
    await takeBackSent(message);
  }
}

export async function recordNewlySent(message: OutgoingMessage): Promise<void> {
  if (message.kind === LeadMessageKind.first) {
    await reportFailure("lead_message_record", async () => recordSent(message), {
      leadMessageId: message.id,
    });
  }
}

export async function settleSent(message: OutgoingMessage, facts: SentFacts): Promise<void> {
  if (await repositories.leadMessage.markSent(message, facts)) {
    await recordNewlySent(message);
  }
}
