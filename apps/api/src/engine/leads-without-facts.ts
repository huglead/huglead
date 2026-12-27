import { repositories } from "@huglead/db";
import { engineConstants } from "./constants.js";
import { enqueueAll } from "./enqueue.js";

const { leadsPerTick, minAgeMs, retryAfterMs } = engineConstants.withoutFacts;

export async function sendLeadsWithoutFacts(now: Date = new Date()): Promise<void> {
  const leadIds = await repositories.lead.listIdsWithoutFacts({
    createdBefore: new Date(now.getTime() - minAgeMs),
    limit: leadsPerTick,
    triedBefore: new Date(now.getTime() - retryAfterMs),
  });

  await enqueueAll(leadIds.map((leadId) => ({ type: "lead.enrich", leadId, factsOnly: true })));
}
