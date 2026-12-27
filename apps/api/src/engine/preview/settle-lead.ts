import { LeadStatus, repositories } from "@huglead/db";
import { hideMismatch } from "../targeting/hidden-leads.js";
import { enqueuePreviewLeads } from "./resume-paid-work.js";

interface LookedUpLead {
  leadId: string;
  productId: string;
}

export async function settlePreviewLead({ leadId, productId }: LookedUpLead): Promise<boolean> {
  if (await hideMismatch(leadId)) {
    await enqueuePreviewLeads(productId);
    return false;
  }

  return repositories.lead.updateIfStatus(leadId, [LeadStatus.new], { lookupEndedAt: new Date() });
}
