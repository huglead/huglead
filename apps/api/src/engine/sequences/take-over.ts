import { repositories } from "@huglead/db";
import { reportFailure } from "../report-failure.js";

interface OwnLead {
  leadId: string;
  organizationId: string;
}

export async function takeOver(lead: OwnLead): Promise<void> {
  await repositories.sequenceLead.takeOver(lead, new Date());
}

export async function takeOverAfterSending({ leadId, organizationId }: OwnLead): Promise<void> {
  await reportFailure("sequence_take_over", async () => takeOver({ leadId, organizationId }), {
    leadId,
  });
}
