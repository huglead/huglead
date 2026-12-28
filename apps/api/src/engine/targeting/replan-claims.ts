import type { CampaignProduct } from "@huglead/db";
import { claimPlaces } from "../../lib/claim-places.js";
import { claimOnce, readClaim, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import type { EngineMessageOf } from "../messages.js";
import { planInputsHash } from "./plan-inputs.js";

type ReplanMessage = EngineMessageOf<"searches.replan">;

const { dailyPlaces, expiresMs, missedForMs } = engineConstants.searchReplans;

function sessionKey(productId: string): string {
  return `engine:replan-session:${productId}`;
}

function owedCustomerKey(productId: string): string {
  return `engine:owed-customer:${productId}`;
}

function plannedForKey({ id }: CampaignProduct): string {
  return `engine:planned-for:${id}`;
}

async function rememberPlannedFor(product: CampaignProduct): Promise<void> {
  await claimOnce(plannedForKey(product), missedForMs, planInputsHash(product));
}

export async function startReplanSession(
  { changedAt, productId }: ReplanMessage,
  before: CampaignProduct,
): Promise<boolean> {
  if (!(await claimOnce(sessionKey(productId), expiresMs, changedAt))) {
    return false;
  }

  await rememberPlannedFor(before);
  return true;
}

export async function endReplanSession(productId: string, startedBy?: string): Promise<void> {
  await releaseClaim(sessionKey(productId), startedBy);
}

export async function oweCustomer(productId: string, since: string): Promise<void> {
  const key = owedCustomerKey(productId);
  await releaseClaim(key);
  await claimOnce(key, missedForMs, since);
}

export async function customerOwedSince(productId: string): Promise<string | null> {
  return readClaim(owedCustomerKey(productId));
}

export async function settleCustomer(productId: string, owedSince?: string): Promise<void> {
  await releaseClaim(owedCustomerKey(productId), owedSince);
}

export async function takeReplanPlace({ changedAt, productId }: ReplanMessage): Promise<boolean> {
  const places = await claimPlaces([{ ...dailyPlaces, key: `engine:replan:${productId}` }], {
    id: changedAt,
    reuseAfterMs: 0,
  });

  return places !== null;
}

export async function isPlannedFor(product: CampaignProduct): Promise<boolean> {
  return (await readClaim(plannedForKey(product))) === planInputsHash(product);
}

export async function markPlannedFor(product: CampaignProduct): Promise<void> {
  await releaseClaim(plannedForKey(product));
  await rememberPlannedFor(product);
}
