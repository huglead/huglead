import { type CampaignProduct, type ProductQueryWithQuery, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import {
  findCampaignProduct,
  otherCampaignsOf,
  updateCampaignProduct,
} from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { isBuildStalled } from "../profile/build-stalled.js";
import { planSearches } from "../profile/plan-searches.js";
import {
  type BuyerSource,
  isBuyerSearch,
  isReplaceable,
  liveOf,
  markDropped,
  type SearchMix,
} from "../profile/searches.js";
import { writeProfile } from "../profile/write-profile.js";
import { swapOneForOne } from "../swap-searches.js";
import { isPlanOutdated } from "../targeting/plan-inputs.js";
import {
  endReplanSession,
  findCustomerDebt,
  isOutdatedIcp,
  isPlannedFor,
  markPlannedFor,
  settleCustomer,
  takeReplanPlace,
} from "../targeting/replan-claims.js";
import { msUntilStill } from "../targeting/until-still.js";
import { runClaimed } from "./run-claimed.js";

type ReplanMessage = EngineMessageOf<"searches.replan">;

const { longestWaitMs, sessionMs, waitForPlaceMs } = engineConstants.searchReplans;
const RUN_TTL_MS = time.TEN_MINUTES;

async function tryAgainIn(ms: number, message: ReplanMessage): Promise<void> {
  await enqueue(message, { delaySeconds: Math.ceil(ms / time.ONE_SECOND) });
}

function roomForAsMany(live: readonly ProductQueryWithQuery[]): SearchMix {
  const countOn = (source: BuyerSource) =>
    live.filter(({ query }) => isBuyerSearch(query) && query.source === source).length;

  return {
    reddit: countOn("reddit"),
    x: countOn("x"),
    linkedin: countOn("linkedin"),
    web: 0,
    competitor: 0,
    followers: 0,
  };
}

async function settleIfOwed(productId: string, debt: string | null): Promise<void> {
  if (debt !== null) {
    await settleCustomer(productId, debt);
  }
}

async function rewriteIfOwed(
  product: CampaignProduct,
  debt: string | null,
): Promise<CampaignProduct> {
  if (debt === null) {
    return product;
  }

  const { description, icp, id: productId } = product;
  const profile = description === null ? null : await writeProfile(product, null);
  const isShared = (await otherCampaignsOf(product)).length > 0;
  const written =
    profile === null
      ? product
      : await updateCampaignProduct(product, {
          ...(!isShared && isOutdatedIcp(debt, icp) ? { icp: profile.icp } : {}),
          offer: profile.offer,
        });

  if (written === null) {
    throw new Error(`Product ${productId} changed while its offer was written again`);
  }

  await settleCustomer(productId, debt);
  return written;
}

async function replaceSearches(
  product: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
  old: readonly ProductQueryWithQuery[],
  startedAt: Date,
): Promise<void> {
  const planned = await planSearches(
    product,
    markDropped(subscriptions, new Set(old.map(({ queryId }) => queryId)), startedAt),
    roomForAsMany(liveOf(subscriptions)),
  );
  const current = await findCampaignProduct(product.id, product.campaignId);

  if (current?.status !== "ready" || isPlanOutdated(product, current)) {
    return;
  }

  await swapOneForOne({
    old: old
      .filter((search) => isReplaceable(current, search))
      .map(({ gradedCount, query: { source }, queryId }) => ({ gradedCount, queryId, source })),
    planned,
    product,
    replacements: new Map(),
    subscribedAt: startedAt,
  });
  await markPlannedFor(product);
}

async function replan(message: ReplanMessage): Promise<void> {
  const { campaignId, productId } = message;
  const startedAt = new Date();
  const changedAt = new Date(message.changedAt);
  const found = await findCampaignProduct(productId, campaignId);

  if (found?.status === "building" && !isBuildStalled(found)) {
    await tryAgainIn(sessionMs, message);
    return;
  }

  if (found?.status !== "ready") {
    return;
  }

  const debt = await findCustomerDebt(productId);

  if (await isPlannedFor(found)) {
    await settleIfOwed(productId, debt);
    return;
  }

  const subscriptions = await repositories.productQuery.listByCampaignId(campaignId);
  const replaceable = liveOf(subscriptions).filter((search) => isReplaceable(found, search));
  const old = replaceable.filter(({ createdAt }) => createdAt < changedAt);

  if (debt === null && old.length === 0) {
    if (replaceable.length === 0) {
      await markPlannedFor(found);
    }

    return;
  }

  if (!(await takeReplanPlace(message))) {
    await tryAgainIn(waitForPlaceMs, message);
    return;
  }

  const product = await rewriteIfOwed(found, debt);

  if (replaceable.length === 0) {
    await markPlannedFor(product);
  } else if (old.length > 0) {
    await replaceSearches(product, subscriptions, old, startedAt);
  }
}

export async function replanSearchesJob(message: ReplanMessage): Promise<void> {
  const { campaignId, changedAt, productId } = message;
  const claimKey = `engine:replan-run:${campaignId}`;
  const product = await findCampaignProduct(productId, campaignId);
  const waitMs = msUntilStill(product, changedAt, longestWaitMs);

  if (waitMs > 0) {
    await tryAgainIn(waitMs, message);
    return;
  }

  await endReplanSession(campaignId);

  if (!(await claimOnce(claimKey, RUN_TTL_MS))) {
    await tryAgainIn(time.ONE_MINUTE, message);
    return;
  }

  try {
    if ((await findCustomerDebt(productId)) === null) {
      await replan(message);
    } else {
      await runClaimed(`engine:rewrite-customer:${productId}`, message, async () =>
        replan(message),
      );
    }
  } catch (err) {
    if (!isMissingKey(err)) {
      throw err;
    }

    await reportMissingKey("OPENROUTER_API_KEY");
  } finally {
    await releaseClaim(claimKey);
  }
}
