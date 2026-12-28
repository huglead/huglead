import { type CampaignProduct, repositories } from "@huglead/db";
import { claimOnce, readClaim, releaseClaim } from "../../lib/claims.js";
import { campaignIdsOf } from "../campaign-product.js";
import { campaignStartOf } from "../campaign-starts.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { competitorKey, isChosenKeyword, liveOf } from "../profile/searches.js";
import { dropOutdated } from "./drop-outdated.js";
import { findSettledProduct } from "./settle-targeting.js";

type MissableMessage = EngineMessageOf<"campaign.start" | "searches.replan" | "targeting.apply">;

function missedKey(campaignId: string, type: MissableMessage["type"]): string {
  return `engine:missed:${type}:${campaignId}`;
}

async function markMissed(campaignId: string, type: MissableMessage["type"]): Promise<void> {
  await claimOnce(missedKey(campaignId, type), engineConstants.searchReplans.missedForMs);
}

export async function rememberMissedReplan(campaignId: string): Promise<void> {
  await markMissed(campaignId, "searches.replan");
}

export async function rememberMissed(message: MissableMessage): Promise<void> {
  const { campaignId, productId, type } = message;
  const access = await repositories.engineAccess.ofProduct(productId);
  const product = access === null ? null : await findSettledProduct(message);

  if (product === null) {
    return;
  }

  if (message.type === "targeting.apply") {
    await dropOutdated(product, message);
  }

  await markMissed(campaignId, type);
}

async function everythingChosen(
  product: CampaignProduct,
  changedAt: string,
): Promise<EngineMessageOf<"targeting.apply">> {
  const { campaignId, competitors, keywords } = product;
  const live = liveOf(await repositories.productQuery.listByCampaignId(campaignId));

  return {
    type: "targeting.apply",
    ...campaignIdsOf(product),
    changedAt,
    addedCompetitors: competitors.map(competitorKey),
    addedKeywords: keywords.filter(
      (keyword) => !live.some(({ query }) => isChosenKeyword({ keywords: [keyword] }, query)),
    ),
    haveTargetsChanged: false,
    removedCompetitors: [],
    removedKeywords: [],
  };
}

async function sendIfMissed<T extends MissableMessage["type"]>(
  campaignId: string,
  type: T,
  messageOf: () => Promise<EngineMessageOf<T>>,
): Promise<boolean> {
  const key = missedKey(campaignId, type);

  if ((await readClaim(key)) === null) {
    return false;
  }

  await enqueue(await messageOf());
  await releaseClaim(key);
  return true;
}

export async function sendMissedStart(product: CampaignProduct): Promise<boolean> {
  return sendIfMissed(product.campaignId, "campaign.start", async () => campaignStartOf(product));
}

export async function sendMissedChanges(
  product: CampaignProduct,
  missedBefore: Date,
): Promise<void> {
  const { campaignId } = product;
  const changedAt = missedBefore.toISOString();

  await sendIfMissed(campaignId, "targeting.apply", () => everythingChosen(product, changedAt));
  await sendIfMissed(campaignId, "searches.replan", async () => ({
    type: "searches.replan",
    ...campaignIdsOf(product),
    changedAt,
  }));
}
