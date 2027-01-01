import { type CampaignProduct, type LeadWithContext, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { createLeads } from "../grading/create-leads.js";
import { decidedLeadsOf, learnFrom, type RejectionLessons } from "../grading/rejection-lessons.js";
import { linkSecondActions } from "../grading/second-actions.js";
import { fitLossesOf, LIKE_REJECTED, weighedAgain, weighLead } from "../grading/weigh-grades.js";
import type { UnfinishedJob } from "../handlers.js";
import type { EngineMessageOf } from "../messages.js";
import { profileConstants } from "../profile/constants.js";
import { liveOf, roomIn, searchMixOf } from "../profile/searches.js";
import { wasDroppedForRejections } from "../rejected-searches.js";
import { subscribeProduct } from "../subscriptions.js";
import { findProductAfterWait } from "../targeting/after-wait.js";

const {
  rejectedSearches: { minRejected },
  rejectionLessons: { regradesPerUndo },
} = engineConstants;
const { trackingLimits } = profileConstants;

async function raiseScores(
  { campaignId, id: productId }: CampaignProduct,
  learned: RejectionLessons,
  now: Date,
): Promise<void> {
  const lowered = await repositories.signalGrade.listByFilterReason({
    campaignId,
    filterReason: LIKE_REJECTED,
    limit: regradesPerUndo,
  });
  const unlinked = lowered.filter(({ leadId }) => leadId === null);
  const signalIds = lowered.map(({ signalId }) => signalId);
  const fitLosses = await fitLossesOf(
    unlinked.map(({ signal }) => signal),
    learned,
  );
  const weighed = unlinked.flatMap((grade) => {
    const again = weighedAgain(grade, fitLosses.get(grade.signalId) ?? 0);
    return again === null ? [] : [{ ...again, id: grade.id }];
  });

  for (const { id, score } of weighed) {
    await repositories.signalGrade.reweigh(id, { filterReason: LIKE_REJECTED, score });
  }

  await createLeads({ campaignId, now, productId, signalIds });
  await linkSecondActions({ campaignId, now, signalIds });

  for (const { id, score } of weighed.filter(({ filterReason }) => filterReason === null)) {
    await repositories.signalGrade.clearFilterReason(id, score);
  }

  const leadIds = new Set(lowered.flatMap(({ leadId }) => leadId ?? []));
  const leads = await Promise.all([...leadIds].map((id) => repositories.lead.findById(id)));

  for (const lead of leads.filter((found) => found !== null)) {
    await weighLead(lead, campaignId, learned);
  }
}

async function bringBackSearch(
  product: CampaignProduct,
  { topSignalId }: LeadWithContext,
  now: Date,
): Promise<void> {
  const { campaignId } = product;
  const queryId =
    topSignalId === null
      ? null
      : await repositories.signalGrade.findQueryId(campaignId, topSignalId);
  const subscriptions = await repositories.productQuery.listByCampaignId(campaignId);
  const dropped = subscriptions.find((subscription) => subscription.queryId === queryId);

  if (dropped === undefined || dropped.droppedAt === null) {
    return;
  }

  const { droppedAt, origin, query } = dropped;
  const isStillRejected = await repositories.productQuery.hasOnlyRejected({
    campaignId,
    minRejected,
    queryId: query.id,
  });

  if (
    isStillRejected ||
    !(await wasDroppedForRejections({ campaignId, droppedAt, queryId: query.id }))
  ) {
    return;
  }

  const replacements = liveOf(subscriptions).filter(
    ({ createdAt, query: { source }, subscribedAt }) =>
      source === query.source &&
      [createdAt, subscribedAt].some((addedAt) => addedAt.getTime() === droppedAt.getTime()),
  );
  const idle = replacements.find(({ leadCount }) => leadCount === 0);
  const mix = searchMixOf(product, subscriptions);
  const limits = replacements.length === 0 ? { ...mix, ...trackingLimits } : mix;

  if (idle === undefined && roomIn(query.source, subscriptions, limits[query.source]) === 0) {
    return;
  }

  await subscribeProduct({ ...query, origin, product }, now);

  if (idle !== undefined) {
    await repositories.productQuery.drop({ campaignId, leadCount: 0, now, queryId: idle.queryId });
  }
}

export async function rejectionChangedJob(
  message: EngineMessageOf<"rejection.changed">,
): Promise<UnfinishedJob | undefined> {
  const now = new Date();
  const lead = await repositories.lead.findById(message.leadId);
  const product = lead === null ? null : await findProductAfterWait(lead, message);

  if (product === "waiting") {
    return product;
  }

  if (lead === null || product === null || product.status === "paused") {
    return undefined;
  }

  await raiseScores(
    product,
    await learnFrom(product, await decidedLeadsOf(product.campaignId)),
    now,
  );
  await bringBackSearch(product, lead, now);
  return undefined;
}
