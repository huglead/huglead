import {
  type BuyingEvent,
  type CampaignProduct,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { enqueue } from "../enqueue.js";
import type { QueryDescription } from "../fingerprint.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { eventsOf, isSearchWanted, missingEvents } from "../profile/buying-events.js";
import { planEventSearches } from "../profile/plan-events.js";
import { liveOf } from "../profile/searches.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import { findSettledProduct } from "../targeting/settle-targeting.js";
import { haveSameTargets } from "../targeting/targets.js";
import { CLAIMED_DELAY_SECONDS, runClaimed } from "./run-claimed.js";

interface TrackedProduct {
  live: ProductQueryWithQuery[];
  missing: BuyingEvent[];
  product: CampaignProduct;
}

type PlanMessage = EngineMessageOf<"events.plan">;

async function findTracked(message: PlanMessage): Promise<TrackedProduct | null> {
  const { events } = message;
  const product = await findSettledProduct(message);

  if (product?.status !== "ready") {
    return null;
  }

  const live = liveOf(await repositories.productQuery.listByCampaignId(product.campaignId));
  const missing = missingEvents(product, live).filter((event) => events?.includes(event) ?? true);
  return { live, missing, product };
}

async function planOrReportMissingKey({
  missing,
  product,
}: TrackedProduct): Promise<QueryDescription[]> {
  try {
    return await planEventSearches(product, missing);
  } catch (err) {
    if (!isMissingKey(err)) {
      throw err;
    }

    await reportMissingKey("OPENROUTER_API_KEY");
    return [];
  }
}

async function planAgainIfOutdated(
  planned: CampaignProduct,
  queryIds: readonly string[],
  message: PlanMessage,
): Promise<void> {
  const product = await findSettledProduct(message);

  if (product === null || haveSameTargets(product, planned)) {
    return;
  }

  const { campaignId } = product;

  for (const queryId of queryIds) {
    await repositories.productQuery.drop({ campaignId, now: new Date(), queryId });
  }

  await enqueue(message, { delaySeconds: CLAIMED_DELAY_SECONDS });
}

async function matchSearches(message: PlanMessage, sources: SignalSources): Promise<void> {
  const tracked = await findTracked(message);

  if (tracked === null) {
    return;
  }

  const { campaignId } = tracked.product;

  for (const { query, queryId } of tracked.live) {
    if (!isSearchWanted(tracked.product, query)) {
      await repositories.productQuery.drop({ campaignId, now: new Date(), queryId });
    }
  }

  if (tracked.missing.length === 0) {
    return;
  }

  const planned = await planOrReportMissingKey(tracked);
  const current = await findTracked(message);

  if (current === null) {
    return;
  }

  const added: string[] = [];

  if (haveSameTargets(current.product, tracked.product)) {
    for (const search of planned) {
      if (eventsOf(search).some((event) => current.missing.includes(event))) {
        const { query } = await subscribeProduct(
          { ...search, product: current.product },
          new Date(),
          sources,
        );
        added.push(query.id);
      }
    }
  }

  await planAgainIfOutdated(tracked.product, added, message);
}

export async function planEventsJob(
  message: PlanMessage,
  sources: SignalSources = signalSources,
): Promise<void> {
  await runClaimed(`engine:plan-events:${message.campaignId}`, message, async () =>
    matchSearches(message, sources),
  );
}
