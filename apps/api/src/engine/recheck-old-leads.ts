import { repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { readClaim, replaceClaim } from "../lib/claims.js";
import { engineConstants } from "./constants.js";
import { hideRuledOutLeads } from "./targeting/hidden-leads.js";

const PROGRESS_KEY = "engine:recheck-old-leads";
const DONE = "done";

async function saveProgress(progress: string): Promise<void> {
  await replaceClaim(PROGRESS_KEY, time.ONE_YEAR, progress);
}

export async function recheckOldLeads(): Promise<void> {
  const progress = await readClaim(PROGRESS_KEY);

  if (progress === DONE) {
    return;
  }

  const campaigns = await repositories.campaign.listIdsAfter(
    progress ?? "",
    engineConstants.campaignRechecksPerTick,
  );

  for (const { id: campaignId, productId } of campaigns) {
    await hideRuledOutLeads({ campaignId, productId });
    await saveProgress(campaignId);
  }

  if (campaigns.length === 0) {
    await saveProgress(DONE);
  }
}
