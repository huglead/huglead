import { LeadStatus, repositories } from "@huglead/db";
import { hideMismatch } from "../targeting/hidden-leads.js";
import { enqueuePreviewLeads } from "./resume-paid-work.js";

interface LookedUpLead {
  leadId: string;
  productId: string;
}

/**
 * Ends the lookups of a lead in a preview, however they went: hides it when it doesn't match, or
 * lets the preview show it. Answers whether it is still a new lead.
 */
export async function settlePreviewLead({ leadId, productId }: LookedUpLead): Promise<boolean> {
  if (await hideMismatch(leadId)) {
    await enqueuePreviewLeads(productId);
    return false;
  }

  return repositories.lead.updateIfStatus(leadId, [LeadStatus.new], { lookupEndedAt: new Date() });
}
