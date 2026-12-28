import {
  type CampaignProduct,
  isOnboarding,
  ProductQueryOrigin,
  type ProductQueryWithQuery,
  repositories,
} from "@huglead/db";
import { campaignIdsOf, findCampaignProduct } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";
import { hasTimeToSearch, previewConstants } from "../preview/constants.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { gradeStoredSignals } from "../signals.js";
import type { SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import { markPlannedFor, wasPlannedForOther } from "../targeting/replan-claims.js";
import { profileConstants } from "./constants.js";
import { startKeywordSearches } from "./keyword-searches.js";
import { planSearches } from "./plan-searches.js";
import {
  competitorKey,
  isBuyerSearch,
  isChosenKeyword,
  isReplaceable,
  liveOf,
  type SearchMix,
  searchMixOf,
  watchedCompetitor,
} from "./searches.js";
import { isStillCurrent } from "./store-profile.js";

type StartKind = "build" | "campaign" | "preview";

export function mayStartSearches({ previewEndsAt }: CampaignProduct): boolean {
  return currentUnpaidRun() === undefined || hasTimeToSearch(previewEndsAt, new Date());
}

export async function isCampaignCurrent(product: CampaignProduct): Promise<boolean> {
  const stored = await findCampaignProduct(product.id, product.campaignId);
  return stored?.status === product.status && stored.version === product.version;
}

function currentSearchesOf(
  product: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
  kind: StartKind,
): ProductQueryWithQuery[] {
  const named = new Set(product.competitors.map(competitorKey));

  return subscriptions.filter((search) => {
    if (kind === "campaign" && search.origin === ProductQueryOrigin.keyword) {
      return search.droppedAt !== null || isChosenKeyword(product, search.query);
    }

    const watched = watchedCompetitor(search);
    return watched === null || (search.droppedAt === null && named.has(watched));
  });
}

async function searchesToKeep(
  product: CampaignProduct,
  all: readonly ProductQueryWithQuery[],
  kind: StartKind,
): Promise<ProductQueryWithQuery[]> {
  const current = currentSearchesOf(product, all, kind);

  if (kind !== "campaign" || !(await wasPlannedForOther(product))) {
    return current;
  }

  const outdated = liveOf(current).filter((search) => isReplaceable(product, search));
  return current.filter((search) => !outdated.includes(search));
}

function mixOf(
  product: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
  kind: StartKind,
): SearchMix {
  if (kind === "preview") {
    return previewConstants.searchMix;
  }

  const mix = searchMixOf(product, subscriptions);
  const named =
    kind === "campaign" || isOnboarding(product)
      ? Math.min(product.competitors.length, profileConstants.trackingLimits.competitor)
      : 0;

  return {
    ...mix,
    competitor: Math.max(mix.competitor, named),
    followers: Math.max(mix.followers, named),
  };
}

export async function gradeStoredPosts(
  product: CampaignProduct,
  subscriptions: readonly ProductQueryWithQuery[],
  kind: StartKind,
): Promise<void> {
  const { campaignId } = product;

  await Promise.all(
    liveOf(currentSearchesOf(product, subscriptions, kind)).map(({ queryId }) =>
      gradeStoredSignals({ campaignId, now: new Date(), queryId }),
    ),
  );
}

export async function startSearches(
  product: CampaignProduct,
  sources: SignalSources,
  kind: StartKind,
): Promise<void> {
  const { campaignId } = product;
  const mayGoOn = async () =>
    mayStartSearches(product) &&
    (await (kind === "campaign" ? isCampaignCurrent(product) : isStillCurrent(product)));
  const before = await repositories.productQuery.listByCampaignId(campaignId);

  await gradeStoredPosts(product, before, kind);

  if (!(await mayGoOn())) {
    return;
  }

  const isPreview = kind === "preview";
  const all = await startKeywordSearches(product, before, { isPreview, sources });
  const subscriptions = await searchesToKeep(product, all, kind);
  const replaced = liveOf(all).filter((search) => !subscriptions.includes(search));
  const mix = mixOf(product, subscriptions, kind);
  const planned = await planSearches(product, subscriptions, mix);

  if (!(await mayGoOn())) {
    return;
  }

  if (liveOf(subscriptions).length === 0 && planned.length === 0) {
    throw new Error("The search plan has no usable search");
  }

  for (const { queryId } of replaced) {
    await repositories.productQuery.drop({ campaignId, now: new Date(), queryId });
  }

  if (kind === "campaign") {
    await markPlannedFor(product);
  }

  for (const search of planned) {
    await subscribeProduct({ ...search, product }, new Date(), sources);
  }
}

export async function queueSecondRound(product: CampaignProduct, startedAt: Date): Promise<void> {
  const live = liveOf(await repositories.productQuery.listByCampaignId(product.campaignId));
  const queryIds = live
    .filter(
      ({ createdAt, query }) =>
        createdAt >= startedAt && isBuyerSearch(query) && !isChosenKeyword(product, query),
    )
    .map(({ queryId }) => queryId);

  if (queryIds.length > 0) {
    await enqueue(
      { type: "searches.extend", ...campaignIdsOf(product), round: 2, queryIds },
      { delaySeconds: profileConstants.roundPauseSeconds },
    );
  }
}
