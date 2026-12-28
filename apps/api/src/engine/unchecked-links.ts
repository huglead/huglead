import { repositories } from "@huglead/db";
import { engineConstants } from "./constants.js";
import { enqueueAll } from "./enqueue.js";

const { leadsPerTick, minAgeMs } = engineConstants.redditLinks;

export async function sendLeadsWithUncheckedLinks(now: Date = new Date()): Promise<void> {
  const leadIds = await repositories.lead.listIdsWithUncheckedLinks({
    createdBefore: new Date(now.getTime() - minAgeMs),
    limit: leadsPerTick,
  });

  await enqueueAll(leadIds.map((leadId) => ({ type: "lead.links", leadId })));
}
