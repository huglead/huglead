import { isOnboarding, type Product, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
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

function hasSameCustomer(before: Product, after: Product): boolean {
  return before.offer === after.offer && before.icp === after.icp;
}

function replanOf(before: Product, after: Product): ReplanMessage | null {
  const { id: productId, status, updatedAt } = after;

  return status === "ready" && isPlanOutdated(before, after)
    ? { type: "searches.replan", productId, changedAt: updatedAt.toISOString() }
    : null;
}

async function claimReplan(
  message: ReplanMessage,
  before: Product,
  after: Product,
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

async function takeBack(before: Product, after: Product): Promise<void> {
  const {
    competitors,
    description,
    exclusions,
    icp,
    keywords,
    offer,
    painPoints,
    status,
    targetCompanySizes,
    targetCompanyTypes,
    targetIndustries,
    targetLocations,
    targetTitles,
    trackedEvents,
  } = before;

  await repositories.product.updateIfUnchanged(after, {
    competitors,
    description,
    exclusions,
    icp,
    keywords,
    offer,
    painPoints,
    status,
    targetCompanySizes,
    targetCompanyTypes,
    targetIndustries,
    targetLocations,
    targetTitles,
    trackedEvents,
  });
}

async function sendReplan(before: Product, after: Product): Promise<void> {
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

async function waitIfChanged(before: Product, after: Targeting): Promise<void> {
  if (startsWork(before, after)) {
    await startWaiting(before);
  }
}

export async function startWaitingKeywords({ id: productId, keywords }: Product): Promise<void> {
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
  product: Product,
  changes: Partial<Targeting>,
): Promise<void> {
  if (!isOnboarding(product)) {
    await waitIfChanged(product, targetingOf(product, changes));
  }
}

export async function sendTargetingChange(before: Product, after: Product): Promise<void> {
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
