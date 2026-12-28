import { type CampaignIds, type CampaignProduct, isOnboarding, type Product } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { findCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { profileConstants } from "../profile/constants.js";
import { targetingSessionStart } from "./targeting-claims.js";
import { msUntilStill } from "./until-still.js";

type WaitingMessage = EngineMessageOf<
  "lead.enrich" | "rejection.changed" | "searches.extend" | "signals.grade"
>;

const { longestHoldMs, longestWaitMs, quietMs, resumeAfterMs } = engineConstants.targetingChanges;
const ROUND_PAUSE_MS = profileConstants.roundPauseSeconds * time.ONE_SECOND;

export async function openWaitOf(product: CampaignProduct): Promise<string | null> {
  return isOnboarding(product) ? null : targetingSessionStart(product.campaignId);
}

function msUntilGraded({ updatedAt }: Product): number {
  return updatedAt.getTime() + quietMs + resumeAfterMs + ROUND_PAUSE_MS - Date.now();
}

function msToHold(product: Product, startedAt: string | null, { type }: WaitingMessage): number {
  return Math.max(
    startedAt === null ? 0 : msUntilStill(product, startedAt, longestWaitMs) + resumeAfterMs,
    type === "searches.extend" ? msUntilGraded(product) : 0,
  );
}

export async function findProductAfterWait(
  { campaignId, productId }: CampaignIds,
  message: WaitingMessage,
): Promise<CampaignProduct | "waiting" | null> {
  const product = await findCampaignProduct(productId, campaignId);
  const startedAt = product === null ? null : await openWaitOf(product);
  const { waitedFor = startedAt } = message;

  if (
    product === null ||
    waitedFor === null ||
    Date.now() - Date.parse(waitedFor) >= longestHoldMs
  ) {
    return product;
  }

  const holdMs = msToHold(product, startedAt, message);

  if (holdMs === 0) {
    return product;
  }

  await enqueue({ ...message, waitedFor }, { delaySeconds: Math.ceil(holdMs / time.ONE_SECOND) });

  return "waiting";
}
