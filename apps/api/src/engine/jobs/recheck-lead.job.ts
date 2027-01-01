import { LeadStatus, repositories } from "@huglead/db";
import { linkKnown } from "../enrichment/lead-person.js";
import type { UnfinishedJob } from "../handlers.js";
import type { EngineMessageOf } from "../messages.js";
import { refreshLeadKeys } from "../refresh-lead-keys.js";
import { findLeadProductAfterWait } from "../targeting/after-wait.js";
import { hideIfRuledOut } from "../targeting/hidden-leads.js";

export async function recheckLeadJob(
  message: EngineMessageOf<"lead.recheck">,
): Promise<UnfinishedJob | undefined> {
  const { leadId, news, words } = message;
  const lead = await repositories.lead.findById(leadId);

  if (lead?.status !== LeadStatus.ready) {
    return undefined;
  }

  if ((await findLeadProductAfterWait(lead, message)) === "waiting") {
    return "waiting";
  }

  if (lead.person === null) {
    await linkKnown(lead, lead.personKey);
  }

  await hideIfRuledOut(leadId, { news, words });
  await refreshLeadKeys(leadId);

  return undefined;
}
