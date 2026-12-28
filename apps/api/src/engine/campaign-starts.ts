import { type CampaignProduct, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimPlaces } from "../lib/claim-places.js";
import { claimOnce } from "../lib/claims.js";
import { campaignIdsOf } from "./campaign-product.js";
import { engineConstants } from "./constants.js";
import { enqueue } from "./enqueue.js";
import type { EngineMessageOf } from "./messages.js";
import { reportFailure } from "./report-failure.js";
import { needsStart } from "./targeting/was-started.js";

const { againAfterMs, dailyPlaces, oldPlanAfterMs, unchangedForMs } =
  engineConstants.campaignStarts;
const { quietMs } = engineConstants.targetingChanges;

type Campaign = Pick<CampaignProduct, "campaignId" | "id">;

export function campaignStartOf(campaign: Campaign): EngineMessageOf<"campaign.start"> {
  return {
    type: "campaign.start",
    ...campaignIdsOf(campaign),
    startedAt: new Date().toISOString(),
  };
}

export async function sendCampaignStart(campaign: Campaign): Promise<void> {
  await enqueue(campaignStartOf(campaign));
}

export async function sendNewCampaignStart(campaign: Campaign): Promise<void> {
  await reportFailure(
    "engine_new_campaign",
    async () => enqueue(campaignStartOf(campaign), { delaySeconds: quietMs / time.ONE_SECOND }),
    { ...campaignIdsOf(campaign) },
  );
}

async function mayStartAgain(campaignId: string): Promise<boolean> {
  const key = `engine:campaign-restart:${campaignId}`;

  return (
    (await claimOnce(key, againAfterMs)) &&
    (await claimPlaces([{ ...dailyPlaces, key }], { id: campaignId })) !== null
  );
}

async function sendAgainIfOwed(product: CampaignProduct): Promise<void> {
  if ((await needsStart(product)) && (await mayStartAgain(product.campaignId))) {
    await sendCampaignStart(product);
  }
}

export async function sendOwedCampaignStarts(now: Date = new Date()): Promise<void> {
  const campaigns = await repositories.campaign.listPayingWithoutOldPlan({
    plannedBefore: new Date(now.getTime() - oldPlanAfterMs),
    unchangedSince: new Date(now.getTime() - unchangedForMs),
  });

  await Promise.all(
    campaigns.map((product) =>
      reportFailure("engine_campaign_start", async () => sendAgainIfOwed(product), {
        ...campaignIdsOf(product),
      }),
    ),
  );
}
