import { repositories } from "@huglead/db";
import { reportFailure } from "../report-failure.js";

interface OwnLead {
  leadId: string;
  organizationId: string;
}

/** Ends the sequence for a lead whom a member writes to or decides on by hand. */
export async function takeOver(lead: OwnLead): Promise<void> {
  await repositories.sequenceLead.takeOver(lead, new Date());
}

/** What was sent is sent, so a run ends it for the lead when this fails. */
export async function takeOverAfterSending({ leadId, organizationId }: OwnLead): Promise<void> {
  await reportFailure("sequence_take_over", async () => takeOver({ leadId, organizationId }), {
    leadId,
  });
}
