import { type CampaignProduct, repositories } from "@huglead/db";
import { claimOnce, readClaim, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { competitorKey, isChosenKeyword, liveOf } from "../profile/searches.js";
import { dropOutdated } from "./drop-outdated.js";
import { findSettledProduct } from "./settle-targeting.js";

type MissableMessage = EngineMessageOf<"searches.replan" | "targeting.apply">;

function missedKey(productId: string, type: MissableMessage["type"]): string {
  return `engine:missed:${type}:${productId}`;
}

export async function rememberMissed(message: MissableMessage): Promise<void> {
  const { productId, type } = message;
  const access = await repositories.engineAccess.ofProduct(productId);
  const product = access === null ? null : await findSettledProduct(productId);

  if (product === null) {
    return;
  }

  if (message.type === "targeting.apply") {
    await dropOutdated(product, message);
  }

  await claimOnce(missedKey(productId, type), engineConstants.searchReplans.missedForMs);
}

async function everythingChosen(
  { campaignId, competitors, id: productId, keywords }: CampaignProduct,
  changedAt: string,
): Promise<EngineMessageOf<"targeting.apply">> {
  const live = liveOf(await repositories.productQuery.listByCampaignId(campaignId));

  return {
    type: "targeting.apply",
    productId,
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
  productId: string,
  type: T,
  messageOf: () => Promise<EngineMessageOf<T>>,
): Promise<void> {
  const key = missedKey(productId, type);

  if ((await readClaim(key)) !== null) {
    await enqueue(await messageOf());
    await releaseClaim(key);
  }
}

export async function sendMissedChanges(
  product: CampaignProduct,
  missedBefore: Date,
): Promise<void> {
  const { id: productId } = product;
  const changedAt = missedBefore.toISOString();

  await sendIfMissed(productId, "targeting.apply", () => everythingChosen(product, changedAt));
  await sendIfMissed(productId, "searches.replan", async () => ({
    type: "searches.replan",
    productId,
    changedAt,
  }));
}
