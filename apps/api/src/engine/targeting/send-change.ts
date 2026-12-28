import { type CampaignProduct, isOnboarding, type Product } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { updateCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf, Targeting } from "../messages.js";
import { reportFailure } from "../report-failure.js";
import { isPlanOutdated } from "./plan-inputs.js";
import {
  customerOwedSince,
  endReplanSession,
  oweCustomer,
  settleCustomer,
  startReplanSession,
} from "./replan-claims.js";
import { startWaiting } from "./settle-targeting.js";
import { startsWork, targetingOf } from "./targeting-change.js";

type ReplanMessage = EngineMessageOf<"searches.replan">;

const REPLAN_DELAY_SECONDS = engineConstants.searchReplans.sessionMs / time.ONE_SECOND;

function hasSameCustomer(before: CampaignProduct, after: CampaignProduct): boolean {
  return before.offer === after.offer && before.icp === after.icp;
}

function replanOf(before: CampaignProduct, after: CampaignProduct): ReplanMessage | null {
  const { id: productId, status, updatedAt } = after;

  return status === "ready" && isPlanOutdated(before, after)
    ? { type: "searches.replan", productId, changedAt: updatedAt.toISOString() }
    : null;
}

async function claimReplan(
  message: ReplanMessage,
  before: CampaignProduct,
  after: CampaignProduct,
): Promise<boolean> {
  const { changedAt, productId } = message;

  if (!hasSameCustomer(before, after)) {
    await settleCustomer(productId);
  } else if (after.description !== null && after.description !== before.description) {
    await oweCustomer(productId, changedAt);
  }

  return startReplanSession(message, before);
}

async function giveUpReplan(
  { changedAt, productId }: ReplanMessage,
  owedBefore: string | null,
): Promise<void> {
  await reportFailure(
    "engine_replan_release",
    async () => {
      await endReplanSession(productId, changedAt);
      await settleCustomer(productId, changedAt);

      if (owedBefore !== null) {
        await oweCustomer(productId, owedBefore);
      }
    },
    { productId },
  );
}

type ChangeMarks = Pick<Product, "updatedAt" | "version">;

function isUnchanged(before: ChangeMarks, after: ChangeMarks): boolean {
  return (
    before.version === after.version && before.updatedAt.getTime() === after.updatedAt.getTime()
  );
}

async function takeBack(before: CampaignProduct, after: CampaignProduct): Promise<void> {
  const { campaign, product } = before.rows;
  const { competitors, description, offer, painPoints, status } = product;
  const {
    exclusions,
    icp,
    keywords,
    targetCompanySizes,
    targetCompanyTypes,
    targetIndustries,
    targetLocations,
    targetTitles,
    trackedEvents,
  } = campaign;

  await updateCampaignProduct(after, {
    ...(isUnchanged(product, after.rows.product)
      ? {}
      : { competitors, description, offer, painPoints, status }),
    ...(isUnchanged(campaign, after.rows.campaign)
      ? {}
      : {
          exclusions,
          icp,
          keywords,
          targetCompanySizes,
          targetCompanyTypes,
          targetIndustries,
          targetLocations,
          targetTitles,
          trackedEvents,
        }),
  });
}

async function sendReplan(before: CampaignProduct, after: CampaignProduct): Promise<void> {
  const replan = replanOf(before, after);

  if (replan === null) {
    return;
  }

  const owedBefore = await customerOwedSince(replan.productId);

  try {
    if (await claimReplan(replan, before, after)) {
      await enqueue(replan, { delaySeconds: REPLAN_DELAY_SECONDS });
    }
  } catch (err) {
    await giveUpReplan(replan, owedBefore);
    throw err;
  }
}

async function waitIfChanged(before: CampaignProduct, after: Targeting): Promise<void> {
  if (startsWork(before, after)) {
    await startWaiting(before);
  }
}

export async function startWaitingKeywords({
  id: productId,
  keywords,
}: CampaignProduct): Promise<void> {
  if (keywords.length === 0) {
    return;
  }

  await reportFailure(
    "engine_waiting_keywords",
    async () =>
      enqueue({
        type: "targeting.apply",
        productId,
        changedAt: new Date().toISOString(),
        addedCompetitors: [],
        addedKeywords: [],
        haveTargetsChanged: false,
        removedCompetitors: [],
        removedKeywords: [],
      }),
    { productId },
  );
}

export async function holdTargetingChange(
  product: CampaignProduct,
  changes: Partial<Targeting>,
): Promise<void> {
  if (!isOnboarding(product)) {
    await waitIfChanged(product, targetingOf(product, changes));
  }
}

export async function sendTargetingChange(
  before: CampaignProduct,
  after: CampaignProduct,
): Promise<void> {
  if (isOnboarding(before)) {
    return;
  }

  try {
    await waitIfChanged(before, after);
    await sendReplan(before, after);
  } catch (err) {
    await takeBack(before, after);
    throw err;
  }
}
