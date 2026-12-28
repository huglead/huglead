import {
  repositories,
  type BuyingEvent,
  type CampaignProduct,
  type ProductQueryWithQuery,
} from "@huglead/db";
import { campaignIdsOf } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";
import type { QueryDescription } from "../fingerprint.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { oweEvents, owedEvents, settleEvents } from "../owed-events.js";
import {
  coveredEvents,
  eventsOf,
  isSearchWanted,
  missingEvents,
} from "../profile/buying-events.js";
import { planEventSearches } from "../profile/plan-events.js";
import { liveOf } from "../profile/searches.js";
import { reportFailure } from "../report-failure.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import { findReturning, rememberSwitchedOff } from "../switched-off-searches.js";
import { findSettledProduct } from "../targeting/settle-targeting.js";
import { haveSameTargets } from "../targeting/targets.js";
import { CLAIMED_DELAY_SECONDS, runClaimed } from "./run-claimed.js";

interface TrackedProduct {
  missing: BuyingEvent[];
  product: CampaignProduct;
  subscriptions: ProductQueryWithQuery[];
}

type PlanMessage = EngineMessageOf<"events.plan">;

async function findTracked(message: PlanMessage): Promise<TrackedProduct | null> {
  const { events } = message;
  const product = await findSettledProduct(message);

  if (product?.status !== "ready") {
    return null;
  }

  const subscriptions = await repositories.productQuery.listByCampaignId(product.campaignId);
  const missing = missingEvents(product, liveOf(subscriptions)).filter(
    (event) => events?.includes(event) ?? true,
  );
  return { missing, product, subscriptions };
}

async function dropSwitchedOff({ product, subscriptions }: TrackedProduct): Promise<void> {
  const { campaignId } = product;
  const now = new Date();
  const switchedOff = liveOf(subscriptions).filter(({ query }) => !isSearchWanted(product, query));

  await rememberSwitchedOff(product, switchedOff, now);

  for (const { queryId } of switchedOff) {
    await repositories.productQuery.drop({ campaignId, now, queryId });
  }
}

async function bringBack(
  { missing, product, subscriptions }: TrackedProduct,
  sources: SignalSources,
): Promise<ProductQueryWithQuery[]> {
  const returning = await findReturning(product, missing, subscriptions);

  for (const { origin, query } of returning) {
    await subscribeProduct({ ...query, origin, product }, new Date(), sources);
  }

  return returning;
}

async function planOrReportMissingKey({
  missing,
  product,
}: TrackedProduct): Promise<QueryDescription[] | null> {
  try {
    return await planEventSearches(product, missing);
  } catch (err) {
    if (!isMissingKey(err)) {
      throw err;
    }

    await reportMissingKey("OPENROUTER_API_KEY");
    return null;
  }
}

async function planAgainIfOutdated(
  planned: CampaignProduct,
  queryIds: readonly string[],
  message: PlanMessage,
): Promise<boolean> {
  const product = await findSettledProduct(message);

  if (product === null || haveSameTargets(product, planned)) {
    return false;
  }

  const { campaignId } = product;

  for (const queryId of queryIds) {
    await repositories.productQuery.drop({ campaignId, now: new Date(), queryId });
  }

  await enqueue(message, { delaySeconds: CLAIMED_DELAY_SECONDS });
  return true;
}

async function needsPlan(
  { missing, product }: TrackedProduct,
  { switchedOn = missing }: PlanMessage,
): Promise<boolean> {
  const wanted: string[] = [...switchedOn, ...(await owedEvents(product.campaignId))];
  return missing.some((event) => wanted.includes(event));
}

async function planMissing(
  tracked: TrackedProduct,
  message: PlanMessage,
  sources: SignalSources,
): Promise<void> {
  const { missing, product } = tracked;
  await oweEvents(product.campaignId, missing);
  const planned = await planOrReportMissingKey(tracked);
  const current = await findTracked(message);

  if (planned === null || current === null) {
    return;
  }

  const added: string[] = [];

  if (haveSameTargets(current.product, product)) {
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

  if (!(await planAgainIfOutdated(product, added, message))) {
    const answered = missing.filter((event) => current.missing.includes(event));
    await reportFailure(
      "engine_owed_events",
      async () => settleEvents(product.campaignId, answered),
      { ...campaignIdsOf(product) },
    );
  }
}

async function matchSearches(message: PlanMessage, sources: SignalSources): Promise<void> {
  const tracked = await findTracked(message);

  if (tracked === null) {
    return;
  }

  await dropSwitchedOff(tracked);
  const returned = await bringBack(tracked, sources);
  const queryIds = returned.map(({ queryId }) => queryId);

  if (returned.length > 0 && (await planAgainIfOutdated(tracked.product, queryIds, message))) {
    return;
  }

  const covered = returned.flatMap(({ query }) => coveredEvents(query));
  const missing = tracked.missing.filter((event) => !covered.includes(event));

  if (missing.length > 0 && (await needsPlan({ ...tracked, missing }, message))) {
    await planMissing({ ...tracked, missing }, message, sources);
  }
}

export async function planEventsJob(
  message: PlanMessage,
  sources: SignalSources = signalSources,
): Promise<void> {
  await runClaimed(`engine:plan-events:${message.campaignId}`, message, async () =>
    matchSearches(message, sources),
  );
}
