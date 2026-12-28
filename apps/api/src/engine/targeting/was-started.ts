import { type CampaignProduct, ProductQueryOrigin, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { lastApplied } from "./targeting-claims.js";

type Campaign = Pick<CampaignProduct, "campaignId" | "id">;

function isFirstCampaign({ campaignId, id }: Campaign): boolean {
  return campaignId === id;
}

async function hasOlderPlan(campaignId: string): Promise<boolean> {
  const plannedBefore = new Date(Date.now() - engineConstants.campaignStarts.oldPlanAfterMs);
  const subscriptions = await repositories.productQuery.listByCampaignId(campaignId);

  return subscriptions.some(
    ({ createdAt, origin }) => origin !== ProductQueryOrigin.keyword && createdAt < plannedBefore,
  );
}

export async function wasStarted(campaign: Campaign): Promise<boolean> {
  const { campaignId } = campaign;

  return (
    isFirstCampaign(campaign) ||
    (await lastApplied(campaignId)) !== null ||
    (await hasOlderPlan(campaignId))
  );
}

export async function needsStart(campaign: Campaign): Promise<boolean> {
  return isFirstCampaign(campaign)
    ? (await repositories.productQuery.listByCampaignId(campaign.campaignId)).length === 0
    : !(await wasStarted(campaign));
}
