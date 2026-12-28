import {
  type CampaignIds,
  type CampaignProduct,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { campaignIdsOf, findCampaignProduct } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";
import type { QueryDescription } from "../fingerprint.js";
import type { UnfinishedJob } from "../handlers.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { profileConstants } from "../profile/constants.js";
import { planSearches } from "../profile/plan-searches.js";
import { isBuyerSearch, liveOf, markDropped } from "../profile/searches.js";
import { reportFailure } from "../report-failure.js";
import { isSpendAlarmOn } from "../spend-alarm.js";
import { swapOneForOne } from "../swap-searches.js";
import { findProductAfterWait } from "../targeting/after-wait.js";

const { leadGoal, roundPauseSeconds, searchRounds } = profileConstants;

async function isShortOfLeads(product: CampaignProduct | null): Promise<boolean> {
  return (
    product?.status === "ready" &&
    (await repositories.lead.countWithoutEngagement(product.campaignId)) < leadGoal &&
    !(await isSpendAlarmOn(new Date()))
  );
}

async function planOrReportMissingKey(
  product: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
): Promise<QueryDescription[]> {
  try {
    return await planSearches(product, subscriptions);
  } catch (err) {
    if (!isMissingKey(err)) {
      throw err;
    }

    await reportMissingKey("OPENROUTER_API_KEY");
    return [];
  }
}

async function runRound(
  product: CampaignProduct,
  queryIds: readonly string[],
  replacements: Map<string, string>,
): Promise<string[]> {
  const { campaignId, id: productId, organizationId } = product;
  const subscriptions = await repositories.productQuery.listByCampaignId(campaignId);
  const own = liveOf(subscriptions)
    .map(({ queryId }) => queryId)
    .filter((queryId) => queryIds.includes(queryId));
  const searches = await repositories.productQuery.listBuyerSearches(organizationId);
  const ownFinished = searches.filter(
    (search) =>
      search.campaignId === campaignId &&
      search.progress === "finished" &&
      own.includes(search.queryId),
  );
  const dead = ownFinished.filter(({ leadCount }) => leadCount === 0);

  if (dead.length === 0) {
    return ownFinished.length < own.length ? own : [];
  }

  const kept = own.filter((id) => !dead.some(({ queryId }) => queryId === id));
  const leavingRoom = subscriptions
    .filter(({ query, queryId }) => isBuyerSearch(query) && !kept.includes(queryId))
    .map(({ queryId }) => queryId);
  const planned = await planOrReportMissingKey(
    product,
    markDropped(subscriptions, new Set(leavingRoom), new Date()),
  );

  if (!(await isShortOfLeads(await findCampaignProduct(productId, campaignId)))) {
    return [];
  }

  await swapOneForOne({ old: dead, planned, product, replacements, subscribedAt: new Date() });
  return replacements.size === 0 ? [] : own.map((id) => replacements.get(id) ?? id);
}

async function startNextRound(ids: CampaignIds, round: number, queryIds: string[]): Promise<void> {
  await enqueue(
    { type: "searches.extend", ...ids, round: round + 1, queryIds },
    { delaySeconds: roundPauseSeconds },
  );
}

export async function extendSearchesJob(
  message: EngineMessageOf<"searches.extend">,
): Promise<UnfinishedJob | undefined> {
  const { campaignId, queryIds, round } = message;
  const product = await findProductAfterWait(message, message);

  if (product === "waiting") {
    return product;
  }

  const claimKey = `engine:extend:${campaignId}:${String(round)}`;

  if (
    product === null ||
    !(await isShortOfLeads(product)) ||
    !(await claimOnce(claimKey, time.ONE_DAY))
  ) {
    return undefined;
  }

  const ids = campaignIdsOf(product);
  const replacements = new Map<string, string>();

  try {
    const nextIds = await runRound(product, queryIds, replacements);

    if (nextIds.length > 0 && round < searchRounds) {
      await startNextRound(ids, round, nextIds);
    }
  } catch (err) {
    await reportFailure("engine_extend_release", () => releaseClaim(claimKey), { ...ids });

    if (replacements.size === 0 || round >= searchRounds) {
      throw err;
    }

    reportError(err, { extra: { ...ids, round } });
    await startNextRound(ids, round, [...queryIds, ...replacements.values()]);
  }

  return undefined;
}
