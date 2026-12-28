import { placeLead } from "../targeting/place-lead.js";
import { enqueuePreviewLeads } from "./resume-paid-work.js";

interface LookedUpLead {
  leadId: string;
  productId: string;
}

export async function settlePreviewLead({ leadId, productId }: LookedUpLead): Promise<boolean> {
  const placed = await placeLead(leadId, { lookupEndedAt: new Date() });

  if (placed === "hidden") {
    await enqueuePreviewLeads(productId);
  }

  return placed === "fitting";
}
