import {
  type CampaignProduct,
  type ProductQueryOrigin,
  repositories,
  type SignalQuery,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { engineConstants } from "./constants.js";
import { dispatchQueries } from "./dispatcher.js";
import {
  exactFingerprint,
  isSameSearch,
  type QueryDescription,
  queryFingerprint,
} from "./fingerprint.js";
import { coveredEvents } from "./profile/buying-events.js";
import { liveOf, replacesSearch, watchedCompetitor } from "./profile/searches.js";
import { gradeStoredSignals } from "./signals.js";
import { signalSources, type SignalSources } from "./sources/registry.js";

export interface SubscribeInput extends QueryDescription {
  origin?: ProductQueryOrigin;
  product: Pick<CampaignProduct, "campaignId" | "id" | "organizationId">;
}

type FoundQuery = Awaited<ReturnType<typeof repositories.signalQuery.createIfAbsent>>;

interface Subscription {
  created: boolean;
  query: SignalQuery;
  subscribed: boolean;
}

function firstInterval({ source, spec }: Pick<QueryDescription, "source" | "spec">): number {
  switch (spec.type) {
    case "people":
    case "jobs":
      return engineConstants.eventIntervalMinutes;
    case "followers":
    case "own_followers":
      return engineConstants.followersIntervalMinutes;
    case "own_mentions":
      return engineConstants.ownMentionsIntervalMinutes;
    default:
      return engineConstants.defaultIntervalMinutes[source];
  }
}

function keepsItsTime(query: SignalQuery, subscribed: boolean): boolean {
  const isReadOnReturn = query.source === "web" || query.spec.type === "own_page_followers";
  return coveredEvents(query).length > 0 || (!subscribed && !isReadOnReturn);
}

function returnsAt(query: SignalQuery, subscribed: boolean, now: Date): Date {
  const { intervalMinutes, lastRunAt } = query;

  if (lastRunAt === null || !keepsItsTime(query, subscribed)) {
    return now;
  }

  const nextRead = lastRunAt.getTime() + intervalMinutes * time.ONE_MINUTE;
  return new Date(Math.max(now.getTime(), nextRead));
}

async function findOrCreateQuery(search: QueryDescription, nextRunAt: Date): Promise<FoundQuery> {
  const { kind, source, spec } = search;
  const query = { intervalMinutes: firstInterval(search), kind, nextRunAt, source, spec };
  const shared = await repositories.signalQuery.createIfAbsent({
    ...query,
    fingerprint: queryFingerprint(search),
  });

  return isSameSearch(shared.query, search)
    ? shared
    : repositories.signalQuery.createIfAbsent({ ...query, fingerprint: exactFingerprint(search) });
}

async function dropReplaced(
  search: QueryDescription,
  campaignId: string,
  now: Date,
): Promise<void> {
  const live = liveOf(await repositories.productQuery.listByCampaignId(campaignId));

  await Promise.all(
    live
      .filter((subscription) => replacesSearch(search, subscription))
      .map(({ queryId }) => repositories.productQuery.drop({ campaignId, now, queryId })),
  );
}

export async function subscribeProduct(
  { kind, origin = "planned", product, source, spec }: SubscribeInput,
  now: Date = new Date(),
  sources: SignalSources = signalSources,
): Promise<Subscription> {
  const search: QueryDescription = { kind, source, spec };
  const { created, query: found } = await findOrCreateQuery(search, now);
  const target = { campaignId: product.campaignId, now, queryId: found.id };
  const isCompetitor = watchedCompetitor({ query: search }) !== null;

  if (isCompetitor) {
    await dropReplaced(search, product.campaignId, now);
  }

  const subscribed = await repositories.productQuery.subscribe({
    ...target,
    productId: product.id,
    origin: isCompetitor ? "competitor" : origin,
    organizationId: product.organizationId,
  });
  const nextRunAt = returnsAt(found, subscribed, now);
  const reactivated = await repositories.signalQuery.activateIfStopped(found.id, nextRunAt);
  const query: SignalQuery = reactivated ? { ...found, status: "active", nextRunAt } : found;

  await gradeStoredSignals(target);

  if ((created || reactivated) && nextRunAt <= now && sources.enabled().includes(source)) {
    await dispatchQueries([query], now);
  }

  return { created, query, subscribed };
}
