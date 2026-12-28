import {
  type CampaignProduct,
  type DeadSearchLimits,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce } from "../lib/claims.js";
import { reportError, reportMessage } from "../lib/error-reporting.js";
import { findCampaignProduct } from "./campaign-product.js";
import { engineConstants } from "./constants.js";
import type { QueryDescription } from "./fingerprint.js";
import { isMissingKey, reportMissingKey } from "./missing-key.js";
import { planSearches } from "./profile/plan-searches.js";
import { liveOf, markDropped } from "./profile/searches.js";
import { rememberRejected } from "./rejected-searches.js";
import { reportFailure } from "./report-failure.js";
import { signalSources, type SignalSources } from "./sources/registry.js";
import { subscribeProduct } from "./subscriptions.js";
import { openWaitOf } from "./targeting/after-wait.js";

type SearchPlanner = typeof planSearches;

interface ReplaceContext {
  now: Date;
  plan: SearchPlanner;
  sources: SignalSources;
}

interface Replacement {
  drop: () => Promise<void>;
  product: CampaignProduct;
  queryIds: readonly string[];
}

const {
  dropQueryAfterMs,
  gradeOverdueAfterMs,
  productReplansPerTick,
  rejectedSearches: { candidatesPerTick, minRejected, replanEveryMs },
  sourceSilentAfterMs,
} = engineConstants;

function before(now: Date, ms: number): Date {
  return new Date(now.getTime() - ms);
}

function deadSearchLimits(now: Date): DeadSearchLimits {
  return {
    gradeOverdueBefore: before(now, gradeOverdueAfterMs),
    noLeadSince: before(now, dropQueryAfterMs),
    sourceRanSince: before(now, sourceSilentAfterMs),
  };
}

export async function restartClocks(now: Date = new Date()): Promise<void> {
  await repositories.productQuery.restartClocks(now, deadSearchLimits(now));
}

async function planOrReport(
  product: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
  plan: SearchPlanner,
): Promise<QueryDescription[] | null> {
  try {
    return await plan(product, subscriptions);
  } catch (err) {
    if (isMissingKey(err)) {
      await reportMissingKey("OPENROUTER_API_KEY");
    } else {
      reportError(err, { extra: { phase: "engine_replace_plan", productId: product.id } });
    }

    return null;
  }
}

async function subscribeToAll(
  product: CampaignProduct,
  searches: readonly QueryDescription[],
  { now, sources }: ReplaceContext,
): Promise<number> {
  let subscribed = 0;

  for (const search of searches) {
    await reportFailure(
      "engine_replace_subscribe",
      async () => {
        await subscribeProduct({ ...search, product }, now, sources);
        subscribed += 1;
      },
      { productId: product.id },
    );
  }

  return subscribed;
}

async function findOutsideWait(productId: string): Promise<CampaignProduct | null> {
  const product = await findCampaignProduct(productId);
  return product !== null && (await openWaitOf(product)) === null ? product : null;
}

async function hasOtherPhrase(campaignId: string, claimed: ReadonlySet<string>): Promise<boolean> {
  const live = liveOf(await repositories.productQuery.listByCampaignId(campaignId));
  return live.some(({ query, queryId }) => query.spec.type === "phrase" && !claimed.has(queryId));
}

async function replace(
  { drop, product, queryIds }: Replacement,
  context: ReplaceContext,
): Promise<void> {
  const { campaignId, id: productId } = product;
  const { now, plan } = context;
  const claimed = new Set(queryIds);

  if (claimed.size === 0) {
    return;
  }

  const subscriptions = await repositories.productQuery.listByCampaignId(campaignId);
  const planned = await planOrReport(product, markDropped(subscriptions, claimed, now), plan);

  if (planned === null) {
    return;
  }

  if (planned.length === 0 && !(await hasOtherPhrase(campaignId, claimed))) {
    reportMessage("Searches kept: they are the last and the plan is empty", "warning", {
      extra: { productId, searches: claimed.size },
    });
    return;
  }

  if (planned.length > 0 && (await subscribeToAll(product, planned, context)) === 0) {
    return;
  }

  await drop();
}

async function replaceDeadOf(productId: string, context: ReplaceContext): Promise<void> {
  const product = await findOutsideWait(productId);

  if (product === null) {
    return;
  }

  const { campaignId } = product;
  const { now } = context;
  const claimedAt = before(now, dropQueryAfterMs - time.ONE_DAY);
  const queryIds = await repositories.productQuery.claimDead({
    campaignId,
    claimedAt,
    limits: deadSearchLimits(now),
    now,
  });
  const drop = async () =>
    repositories.productQuery.dropClaimed({ campaignId, claimedAt, now, queryIds });

  await replace({ drop, product, queryIds }, context);
}

async function replaceRejectedOf(product: CampaignProduct, context: ReplaceContext): Promise<void> {
  const { campaignId, id: productId } = product;
  const { now } = context;
  const queryIds = await repositories.productQuery.listRejectedIds({ campaignId, minRejected });
  const drop = async () => {
    await Promise.all(
      queryIds.map((queryId) => rememberRejected({ droppedAt: now, productId, queryId })),
    );
    await repositories.productQuery.dropRejected({ campaignId, minRejected, now, queryIds });
  };

  await replace({ drop, product, queryIds }, context);
}

export async function replaceDeadSearches(
  now: Date = new Date(),
  sources: SignalSources = signalSources,
  plan: SearchPlanner = planSearches,
): Promise<void> {
  const productIds = await repositories.productQuery.listProductIdsWithDead({
    limit: productReplansPerTick,
    limits: deadSearchLimits(now),
  });

  await Promise.all(
    productIds.map((productId) =>
      reportFailure("engine_replace", () => replaceDeadOf(productId, { now, plan, sources }), {
        productId,
      }),
    ),
  );
}

export async function replaceRejectedSearches(
  now: Date = new Date(),
  sources: SignalSources = signalSources,
  plan: SearchPlanner = planSearches,
): Promise<void> {
  const productIds = await repositories.productQuery.listProductIdsWithRejected({
    limit: candidatesPerTick,
    minRejected,
  });
  let replans = 0;

  for (const productId of productIds) {
    const product = replans < productReplansPerTick ? await findOutsideWait(productId) : null;

    if (
      product !== null &&
      (await claimOnce(`engine:replace-rejected:${productId}`, replanEveryMs))
    ) {
      replans += 1;
      await reportFailure(
        "engine_replace_rejected",
        () => replaceRejectedOf(product, { now, plan, sources }),
        { productId },
      );
    }
  }
}
