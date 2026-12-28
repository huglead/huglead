import { type CampaignIds, type CampaignProduct, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { campaignIdsOf, findCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue, enqueueTogether } from "../enqueue.js";
import { runClaimed } from "../jobs/run-claimed.js";
import type { EngineMessage, EngineMessageOf } from "../messages.js";
import { liveOf } from "../profile/searches.js";
import { reportFailure } from "../report-failure.js";
import { targetingOf, workFor } from "./targeting-change.js";
import {
  type AppliedTargeting,
  endTargetingSession,
  isWorkSent,
  lastApplied,
  markWorkSent,
  rememberApplied,
  rememberFirstApplied,
  startTargetingSession,
  targetingSessionStart,
} from "./targeting-claims.js";
import { haveSameTargets } from "./targets.js";

type SettleMessage = EngineMessageOf<"targeting.settle">;

const QUIET_SECONDS = engineConstants.targetingChanges.quietMs / time.ONE_SECOND;

async function sendSettle(product: CampaignProduct, startedAt: string): Promise<void> {
  await enqueue(
    {
      type: "targeting.settle",
      ...campaignIdsOf(product),
      startedAt,
      before: targetingOf(product),
    },
    { delaySeconds: QUIET_SECONDS },
  );
}

export async function rememberFollowed(product: CampaignProduct): Promise<boolean> {
  const id = new Date().toISOString();
  return rememberFirstApplied(product.campaignId, {
    id,
    targeting: targetingOf(product),
    work: [],
  });
}

export async function startWaiting(product: CampaignProduct): Promise<void> {
  const { campaignId, id: productId } = product;
  const startedAt = new Date().toISOString();

  if (!(await startTargetingSession(campaignId, startedAt))) {
    return;
  }

  try {
    await rememberFollowed(product);
    await sendSettle(product, startedAt);
  } catch (err) {
    await reportFailure(
      "engine_targeting_release",
      async () => endTargetingSession(campaignId, startedAt),
      { campaignId, productId },
    );
    throw err;
  }
}

export async function queueSetupChanges(product: CampaignProduct): Promise<string | null> {
  if (await rememberFollowed(product)) {
    return null;
  }

  const queuedAt = new Date().toISOString();
  await sendSettle(product, queuedAt);
  return queuedAt;
}

function plansSignals({ work }: AppliedTargeting): boolean {
  return work.some(
    (job) =>
      job.type === "events.plan" || (job.type === "targeting.apply" && job.haveTargetsChanged),
  );
}

function planningEverything(job: EngineMessage): EngineMessage {
  return job.type === "events.plan" ? { ...job, switchedOn: undefined } : job;
}

async function sendWork(
  campaignId: string,
  applied: AppliedTargeting,
  plansEverything: boolean,
): Promise<boolean> {
  const work = plansEverything ? applied.work.map(planningEverything) : applied.work;
  await enqueueTogether(work.map((body) => ({ body })));
  await markWorkSent(campaignId, applied);
  return plansSignals(applied);
}

async function settle(message: SettleMessage, plansEverything: boolean): Promise<boolean> {
  const { campaignId, productId, startedAt } = message;
  await endTargetingSession(campaignId, startedAt);
  const last = await lastApplied(campaignId);
  let isPlanned = false;

  if (last !== null && !(await isWorkSent(campaignId, last))) {
    isPlanned = await sendWork(campaignId, last, plansEverything);
  }

  const product = await findCampaignProduct(productId, campaignId);

  if (product === null || (await targetingSessionStart(campaignId)) !== null) {
    return isPlanned;
  }

  const id = new Date().toISOString();
  const after = targetingOf(product);
  const before = last?.targeting ?? message.before;
  const live = liveOf(await repositories.productQuery.listByCampaignId(campaignId));
  const work = workFor({
    after,
    before,
    campaignId,
    changedAt: id,
    live: live.map(({ query }) => query),
    productId,
  });

  if (work.length > 0) {
    const targetsChangedAt = haveSameTargets(before, after) ? last?.targetsChangedAt : id;
    const applied = { id, targeting: after, targetsChangedAt, work };
    await rememberApplied(campaignId, applied);
    isPlanned = (await sendWork(campaignId, applied, plansEverything)) || isPlanned;
  }

  return isPlanned;
}

export async function settleTargeting(
  message: SettleMessage,
  plansEverything = false,
): Promise<boolean> {
  let isPlanned = false;

  await runClaimed(`engine:settle-targeting:${message.campaignId}`, message, async () => {
    isPlanned = await settle(message, plansEverything);
  });

  return isPlanned;
}

export async function settleChangesSince(
  { campaignId, productId }: CampaignIds,
  queuedAt: string | null,
): Promise<boolean> {
  const startedAt = (await targetingSessionStart(campaignId)) ?? queuedAt;
  const applied = await lastApplied(campaignId);

  if (startedAt === null || applied === null) {
    return false;
  }

  const { targeting: before } = applied;
  return settleTargeting(
    { type: "targeting.settle", productId, campaignId, startedAt, before },
    true,
  );
}

export async function settleWaitingChanges(
  ids: CampaignIds,
  queuedAt: string | null = null,
): Promise<boolean> {
  let isPlanned = false;

  await reportFailure(
    "engine_waiting_changes",
    async () => {
      isPlanned = await settleChangesSince(ids, queuedAt);
    },
    { ...ids },
  );

  return isPlanned;
}

export async function findSettledProduct({
  campaignId,
  productId,
}: CampaignIds): Promise<CampaignProduct | null> {
  const product = await findCampaignProduct(productId, campaignId);

  if (product === null || (await targetingSessionStart(campaignId)) === null) {
    return product;
  }

  return { ...product, ...(await lastApplied(campaignId))?.targeting };
}
