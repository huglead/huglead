import { type CampaignProduct, isOnboarding, repositories, type UnpaidRunKind } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import { campaignIdsOf, listCampaignProducts, updateCampaignProduct } from "../campaign-product.js";
import { sendCampaignStart } from "../campaign-starts.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { enqueueWaitingLeads, resumePaidWork } from "../preview/resume-paid-work.js";
import { recordSetupFailure } from "../preview/setup-failure.js";
import { BudgetRefusedError, currentUnpaidRun } from "../preview/unpaid-run.js";
import { missingEvents } from "../profile/buying-events.js";
import { completeCompetitors } from "../profile/complete-competitors.js";
import { createTemplates } from "../profile/message-templates.js";
import { ownSearches } from "../profile/own-searches.js";
import { mayStartSearches, queueSecondRound, startSearches } from "../profile/start-searches.js";
import {
  findBuilding,
  isStillCurrent,
  type StoredProfile,
  storeProfile,
} from "../profile/store-profile.js";
import { reportFailure } from "../report-failure.js";
import { signalSources, type SignalSources } from "../sources/registry.js";
import { releaseHiddenLeads } from "../targeting/hidden-leads.js";
import { rememberMissedReplan, sendMissedChanges } from "../targeting/missed-changes.js";
import { queueSetupChanges, settleWaitingChanges } from "../targeting/settle-targeting.js";
import { VendorError } from "../vendor-error.js";

type BuildMessage = EngineMessageOf<"profile.build">;

async function sendPreviewLeads(productId: string): Promise<void> {
  const claimKey = `engine:preview-leads:${productId}`;

  if (!(await claimOnce(claimKey, time.ONE_YEAR))) {
    return;
  }

  try {
    await releaseHiddenLeads(productId);
    await enqueueWaitingLeads(productId);
  } catch (err) {
    await releaseClaim(claimKey);
    throw err;
  }
}

const FINISHED = { status: "ready", onboardingStep: null, previewEndsAt: null } as const;

async function finish({ rows }: CampaignProduct): Promise<void> {
  await repositories.product.updateIfUnchanged(rows.product, FINISHED);
}

async function startFirstCampaign(product: CampaignProduct, sources: SignalSources): Promise<void> {
  await startSearches(product, sources, "build");

  if (!(await isStillCurrent(product))) {
    return;
  }

  await queueSecondRound(product, product.rows.product.updatedAt);

  if (isOnboarding(product)) {
    await sendMissedChanges(product, product.rows.product.updatedAt);
  }

  const queuedAt = isOnboarding(product) ? await queueSetupChanges(product) : null;

  await finish(product);

  const ids = campaignIdsOf(product);
  const isPlanned = await settleWaitingChanges(ids, queuedAt);
  const choseBeforePaying = isOnboarding(product) && product.trackedEvents !== null;

  if (!isPlanned && (choseBeforePaying || missingEvents(product, []).length > 0)) {
    await enqueue({ type: "events.plan", ...ids });
  }

  if (ownSearches(product).length > 0) {
    await enqueue({ type: "accounts.sync", productId: product.id });
  }
}

async function continueCampaigns(campaigns: readonly CampaignProduct[]): Promise<void> {
  for (const campaign of campaigns) {
    await rememberMissedReplan(campaign.campaignId);

    if (campaign.status === "ready") {
      await sendCampaignStart(campaign);
    }
  }
}

async function finishPaidBuild(
  { hasFoundCompetitors, product: described }: StoredProfile,
  sources: SignalSources,
): Promise<void> {
  if (isOnboarding(described)) {
    await sendPreviewLeads(described.id);
  }

  const isIncomplete = !hasFoundCompetitors && isOnboarding(described);
  const product = isIncomplete ? await completeCompetitors(described) : described;

  if (product === null) {
    return;
  }

  const { campaignId } = product;
  const wasPaused = product.rows.campaign.status === "paused";

  if (wasPaused) {
    await rememberMissedReplan(campaignId);
    await finish(product);
  } else {
    await startFirstCampaign(product, sources);
  }

  const campaigns = await listCampaignProducts(product.id);
  await continueCampaigns(
    campaigns.filter((campaign) => wasPaused || campaign.campaignId !== campaignId),
  );
}

async function finishUnpaidBuild(
  product: CampaignProduct,
  kind: UnpaidRunKind,
  sources: SignalSources,
): Promise<void> {
  if (kind === "preview" && mayStartSearches(product)) {
    await startSearches(product, sources, "preview");
  }

  await updateCampaignProduct(product, { status: "ready" });
}

async function resumeIfPaid(productId: string): Promise<boolean> {
  const access = await repositories.engineAccess.ofProduct(productId);

  if (access?.isPaying !== true) {
    return false;
  }

  await resumePaidWork(access.organizationId);
  return true;
}

function endsBuild(err: unknown): boolean {
  const isPreview = currentUnpaidRun()?.kind === "preview";

  return (
    err instanceof BudgetRefusedError || (isPreview && err instanceof VendorError && !err.retryable)
  );
}

async function stopBuild({ productId, startedAt }: BuildMessage): Promise<void> {
  const product = await findBuilding(productId, startedAt);

  if (product !== null) {
    await updateCampaignProduct(product, {
      status: product.offer === "" && product.description === null ? "needs_description" : "ready",
    });
  }
}

async function recordFailedSetup({ productId, startedAt }: BuildMessage, err: unknown) {
  const isForBalance = isBalanceRefusal(err);

  if (!isForBalance && (!(err instanceof VendorError) || err.retryable)) {
    return;
  }

  const product = await findBuilding(productId, startedAt);

  if (product !== null) {
    await recordSetupFailure(product, isForBalance ? "free" : "counted");
  }
}

async function build(
  found: CampaignProduct,
  startedAt: string | undefined,
  sources: SignalSources,
): Promise<void> {
  const stored =
    found.offer === "" || found.icp === ""
      ? await storeProfile(found, startedAt)
      : { hasFoundCompetitors: false, product: found };

  if (stored === null) {
    return;
  }

  const { product } = stored;
  await createTemplates(product);
  const unpaidRun = currentUnpaidRun();

  if (unpaidRun === undefined) {
    await finishPaidBuild(stored, sources);
  } else {
    await finishUnpaidBuild(product, unpaidRun.kind, sources);
    await resumeIfPaid(product.id);
  }
}

export async function buildProfileJob(
  message: BuildMessage,
  sources: SignalSources = signalSources,
): Promise<void> {
  const { productId, startedAt } = message;
  const found = await findBuilding(productId, startedAt);

  if (found === null) {
    return;
  }

  try {
    await build(found, startedAt, sources);
  } catch (err) {
    if (currentUnpaidRun() === undefined) {
      await reportFailure("engine_setup_failure", async () => recordFailedSetup(message, err));
    }

    if (endsBuild(err)) {
      await stopBuild(message);

      if (await resumeIfPaid(productId)) {
        return;
      }
    }

    throw err;
  }
}
