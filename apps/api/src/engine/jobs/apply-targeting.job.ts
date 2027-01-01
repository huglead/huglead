import { type CampaignProduct, repositories } from "@huglead/db";
import { enqueue } from "../enqueue.js";
import { isSameSearch } from "../fingerprint.js";
import type { EngineMessageOf } from "../messages.js";
import { addKeywordSearches } from "../profile/keyword-searches.js";
import {
  competitorKey,
  isChosenKeyword,
  liveOf,
  wantedCompetitorSearches,
} from "../profile/searches.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { subscribeProduct } from "../subscriptions.js";
import { dropOutdated } from "../targeting/drop-outdated.js";
import { bringBackLeads, hideRuledOutLeads } from "../targeting/hidden-leads.js";
import { findSettledProduct } from "../targeting/settle-targeting.js";
import { stopLeftOutLeads } from "../targeting/stop-left-out.js";

type TargetingMessage = EngineMessageOf<"targeting.apply">;

async function subscribeAdded(
  product: CampaignProduct,
  message: TargetingMessage,
  sources: SignalSources,
): Promise<void> {
  const subscriptions = await repositories.productQuery.listByCampaignId(product.campaignId);
  const live = liveOf(subscriptions);
  const added = product.competitors.filter((competitor) =>
    message.addedCompetitors.includes(competitorKey(competitor)),
  );
  const searches = wantedCompetitorSearches(added).filter(
    (search) => !live.some(({ query }) => isSameSearch(query, search)),
  );

  for (const search of searches) {
    await subscribeProduct({ ...search, product }, new Date(), sources);
  }

  const addedAgain = { addedAt: new Date(message.changedAt), keywords: message.addedKeywords };

  await repositories.productQuery.wantAgain({
    addedAt: addedAgain.addedAt,
    campaignId: product.campaignId,
    queryIds: subscriptions
      .filter(({ droppedAt, query }) => droppedAt !== null && isChosenKeyword(addedAgain, query))
      .map(({ queryId }) => queryId),
  });
  await addKeywordSearches(product, subscriptions, { addedAgain, sources });
}

async function dropTakenBack(product: CampaignProduct, message: TargetingMessage): Promise<void> {
  const current = await findSettledProduct(message);

  if (current !== null && current.updatedAt > product.updatedAt) {
    await dropOutdated(current, {
      ...message,
      changedAt: new Date().toISOString(),
      haveTargetsChanged: false,
      removedCompetitors: message.addedCompetitors,
      removedKeywords: message.addedKeywords,
    });
  }
}

export async function applyTargetingJob(
  message: TargetingMessage,
  sources: SignalSources = signalSources,
): Promise<void> {
  const { campaignId, haveTargetsChanged, productId } = message;
  const product = await findSettledProduct(message);

  if (product === null) {
    return;
  }

  await hideRuledOutLeads(message);
  await stopLeftOutLeads(message);
  await dropOutdated(product, message);
  await subscribeAdded(product, message, sources);
  await dropTakenBack(product, message);

  if (haveTargetsChanged) {
    await enqueue({ type: "events.plan", productId, campaignId });
  }

  await bringBackLeads(message);
}
