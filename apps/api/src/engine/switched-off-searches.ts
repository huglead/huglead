import {
  type BuyingEvent,
  type CampaignProduct,
  isOnboarding,
  type ProductQueryWithQuery,
} from "@huglead/db";
import { claimOnce, readClaim } from "../lib/claims.js";
import { engineConstants } from "./constants.js";
import { coveredEvents } from "./profile/buying-events.js";
import { planInputsHash } from "./targeting/plan-inputs.js";
import { type AppliedTargeting, lastApplied } from "./targeting/targeting-claims.js";
import { haveSameTargets } from "./targeting/targets.js";

function claimKeyOf(droppedAt: Date, { campaignId, queryId }: ProductQueryWithQuery): string {
  return `engine:switched-off-search:${campaignId}:${queryId}:${droppedAt.toISOString()}`;
}

function isPlannedForTargets(
  product: CampaignProduct,
  { targeting, targetsChangedAt }: AppliedTargeting,
  { subscribedAt }: ProductQueryWithQuery,
): boolean {
  return (
    haveSameTargets(targeting, product) &&
    (targetsChangedAt === undefined || subscribedAt >= new Date(targetsChangedAt))
  );
}

export async function rememberSwitchedOff(
  product: CampaignProduct,
  switchedOff: readonly ProductQueryWithQuery[],
  droppedAt: Date,
): Promise<void> {
  if (isOnboarding(product)) {
    return;
  }

  const applied = await lastApplied(product.campaignId);
  const returnable = switchedOff.filter(
    (subscription) => applied === null || isPlannedForTargets(product, applied, subscription),
  );

  for (const subscription of returnable) {
    await claimOnce(
      claimKeyOf(droppedAt, subscription),
      engineConstants.switchedOffSearches.returnableForMs,
      planInputsHash(product),
    );
  }
}

async function mayReturn(
  product: CampaignProduct,
  subscription: ProductQueryWithQuery,
): Promise<boolean> {
  const { droppedAt } = subscription;

  return (
    droppedAt !== null &&
    (await readClaim(claimKeyOf(droppedAt, subscription))) === planInputsHash(product)
  );
}

export async function findReturning(
  product: CampaignProduct,
  events: readonly BuyingEvent[],
  subscriptions: readonly ProductQueryWithQuery[],
): Promise<ProductQueryWithQuery[]> {
  const ofEvents = subscriptions.filter(({ query }) =>
    coveredEvents(query).some((event) => events.includes(event)),
  );
  const areReturnable = await Promise.all(
    ofEvents.map(async (subscription) => mayReturn(product, subscription)),
  );
  const returnable = ofEvents.filter((_, index) => areReturnable[index]);

  const newest = events.flatMap((event) => {
    const ofEvent = returnable.filter(({ query }) => coveredEvents(query).includes(event));
    const lastDroppedAt = Math.max(...ofEvent.map(({ droppedAt }) => Number(droppedAt)));
    return ofEvent.filter(({ droppedAt }) => Number(droppedAt) === lastDroppedAt);
  });

  return [...new Set(newest)];
}
