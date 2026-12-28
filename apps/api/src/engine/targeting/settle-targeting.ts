import { type CampaignProduct, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { findCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue, enqueueTogether } from "../enqueue.js";
import { runClaimed } from "../jobs/run-claimed.js";
import type { EngineMessageOf } from "../messages.js";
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

type SettleMessage = EngineMessageOf<"targeting.settle">;

const QUIET_SECONDS = engineConstants.targetingChanges.quietMs / time.ONE_SECOND;

async function sendSettle(product: CampaignProduct, startedAt: string): Promise<void> {
  await enqueue(
    {
      type: "targeting.settle",
      productId: product.id,
      startedAt,
      before: targetingOf(product),
    },
    { delaySeconds: QUIET_SECONDS },
  );
}

export async function rememberFollowed(product: CampaignProduct): Promise<boolean> {
  const id = new Date().toISOString();
  return rememberFirstApplied(product.id, { id, targeting: targetingOf(product), work: [] });
}

export async function startWaiting(product: CampaignProduct): Promise<void> {
  const { id: productId } = product;
  const startedAt = new Date().toISOString();

  if (!(await startTargetingSession(productId, startedAt))) {
    return;
  }

  try {
    await rememberFollowed(product);
    await sendSettle(product, startedAt);
  } catch (err) {
    await reportFailure(
      "engine_targeting_release",
      async () => endTargetingSession(productId, startedAt),
      { productId },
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

async function sendWork(productId: string, applied: AppliedTargeting): Promise<boolean> {
  await enqueueTogether(applied.work.map((body) => ({ body })));
  await markWorkSent(productId, applied);
  return plansSignals(applied);
}

async function settle({ before, productId, startedAt }: SettleMessage): Promise<boolean> {
  await endTargetingSession(productId, startedAt);
  const last = await lastApplied(productId);
  let isPlanned = false;

  if (last !== null && !(await isWorkSent(productId, last))) {
    isPlanned = await sendWork(productId, last);
  }

  const product = await findCampaignProduct(productId);

  if (product === null || (await targetingSessionStart(productId)) !== null) {
    return isPlanned;
  }

  const id = new Date().toISOString();
  const after = targetingOf(product);
  const live = liveOf(await repositories.productQuery.listByCampaignId(product.campaignId));
  const work = workFor({
    after,
    before: last?.targeting ?? before,
    changedAt: id,
    live: live.map(({ query }) => query),
    productId,
  });

  if (work.length > 0) {
    const applied = { id, targeting: after, work };
    await rememberApplied(productId, applied);
    isPlanned = (await sendWork(productId, applied)) || isPlanned;
  }

  return isPlanned;
}

export async function settleTargeting(message: SettleMessage): Promise<boolean> {
  let isPlanned = false;

  await runClaimed(`engine:settle-targeting:${message.productId}`, message, async () => {
    isPlanned = await settle(message);
  });

  return isPlanned;
}

export async function settleWaitingChanges(
  productId: string,
  queuedAt: string | null = null,
): Promise<boolean> {
  let isPlanned = false;

  await reportFailure(
    "engine_waiting_changes",
    async () => {
      const startedAt = (await targetingSessionStart(productId)) ?? queuedAt;
      const applied = startedAt === null ? null : await lastApplied(productId);

      if (startedAt !== null && applied !== null) {
        const { targeting: before } = applied;
        isPlanned = await settleTargeting({
          type: "targeting.settle",
          productId,
          startedAt,
          before,
        });
      }
    },
    { productId },
  );

  return isPlanned;
}

export async function findSettledProduct(productId: string): Promise<CampaignProduct | null> {
  const product = await findCampaignProduct(productId);

  if (product === null || (await targetingSessionStart(productId)) === null) {
    return product;
  }

  return { ...product, ...(await lastApplied(productId))?.targeting };
}
