import { repositories } from "@huglead/db";
import { checkRedditLinks } from "../enrichment/reddit-links.js";
import type { EngineMessageOf } from "../messages.js";
import { reportFailure } from "../report-failure.js";

export async function leadLinksJob({ leadId }: EngineMessageOf<"lead.links">): Promise<void> {
  if (await repositories.lead.takeLinksCheck(leadId, new Date())) {
    await reportFailure("lead_links", async () => checkRedditLinks(leadId), { leadId });
  }
}
