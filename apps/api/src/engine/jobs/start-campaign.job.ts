import { type CampaignProduct, isOnboarding } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { campaignIdsOf, findCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { continueCampaign } from "../continue-campaign.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { isCampaignCurrent, queueSecondRound, startSearches } from "../profile/start-searches.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { rememberMissedReplan } from "../targeting/missed-changes.js";
import { wasPlannedForOther } from "../targeting/replan-claims.js";
import { settleChangesSince } from "../targeting/settle-targeting.js";
import { targetingOf } from "../targeting/targeting-change.js";
import { rememberApplied } from "../targeting/targeting-claims.js";
import { msUntilStill } from "../targeting/until-still.js";
import { needsStart } from "../targeting/was-started.js";
import { runClaimed } from "./run-claimed.js";

type StartMessage = EngineMessageOf<"campaign.start">;

const { longestWaitMs, quietMs } = engineConstants.targetingChanges;

async function runAgainIn(ms: number, message: StartMessage): Promise<void> {
  await enqueue(message, { delaySeconds: Math.ceil(ms / time.ONE_SECOND) });
}

async function startCampaign(
  product: CampaignProduct,
  message: StartMessage,
  sources: SignalSources,
): Promise<void> {
  const waitMs = msUntilStill(product, message.startedAt, longestWaitMs);

  if (waitMs > 0) {
    await runAgainIn(waitMs, message);
    return;
  }

  await startSearches(product, sources, "campaign");

  if (!(await isCampaignCurrent(product))) {
    await runAgainIn(quietMs, message);
    return;
  }

  await queueSecondRound(product, product.rows.campaign.createdAt);
  await rememberApplied(product.campaignId, {
    id: new Date().toISOString(),
    targeting: targetingOf(product),
    work: [],
  });
  await enqueue(message);
}

async function startOrContinue(message: StartMessage, sources: SignalSources): Promise<void> {
  const product = await findCampaignProduct(message.productId, message.campaignId);

  if (product?.status !== "ready" || isOnboarding(product)) {
    return;
  }

  if (await needsStart(product)) {
    await startCampaign(product, message, sources);
    return;
  }

  if (await wasPlannedForOther(product)) {
    await rememberMissedReplan(product.campaignId);
  }

  await continueCampaign(product, async () =>
    settleChangesSince(campaignIdsOf(product), new Date().toISOString()),
  );
}

export async function startCampaignJob(
  message: StartMessage,
  sources: SignalSources = signalSources,
): Promise<void> {
  await runClaimed(`engine:campaign-start:${message.campaignId}`, message, async () =>
    startOrContinue(message, sources),
  );
}
