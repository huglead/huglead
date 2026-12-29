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

/**
 * Hides the leads who already worked for a competitor before such people were kept out. Runs through
 * every campaign once, so it can go when production has done that.
 */
export async function recheckOldLeads(): Promise<void> {
  const progress = await readClaim(PROGRESS_KEY);

  if (progress === DONE) {
    return;
  }

  if (progress === null) {
    await repositories.person.releaseNamedCompanies();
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
