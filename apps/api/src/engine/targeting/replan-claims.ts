import type { CampaignProduct } from "@huglead/db";
import { claimPlaces } from "../../lib/claim-places.js";
import { claimOnce, readClaim, releaseClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import { hashOf } from "../fingerprint.js";
import type { EngineMessageOf } from "../messages.js";
import { planInputsHash } from "./plan-inputs.js";

type ReplanMessage = EngineMessageOf<"searches.replan">;

const { dailyPlaces, expiresMs, missedForMs } = engineConstants.searchReplans;

function sessionKey(campaignId: string): string {
  return `engine:replan-session:${campaignId}`;
}

function owedCustomerKey(productId: string): string {
  return `engine:owed-customer:${productId}`;
}

function plannedForKey({ campaignId }: CampaignProduct): string {
  return `engine:planned-for:${campaignId}`;
}

export async function rememberPlannedFor(product: CampaignProduct): Promise<void> {
  await claimOnce(plannedForKey(product), missedForMs, planInputsHash(product));
}

export async function startReplanSession(
  { campaignId, changedAt }: ReplanMessage,
  before: CampaignProduct,
): Promise<boolean> {
  if (!(await claimOnce(sessionKey(campaignId), expiresMs, changedAt))) {
    return false;
  }

  await rememberPlannedFor(before);
  return true;
}

export async function endReplanSession(campaignId: string, startedBy?: string): Promise<void> {
  await releaseClaim(sessionKey(campaignId), startedBy);
}

export function customerDebt(since: string, outdatedIcp?: string): string {
  return outdatedIcp === undefined ? since : `${since} ${hashOf(outdatedIcp)}`;
}

export function isOutdatedIcp(debt: string, icp: string): boolean {
  return debt.endsWith(` ${hashOf(icp)}`);
}

export async function oweCustomer(productId: string, debt: string): Promise<void> {
  const key = owedCustomerKey(productId);
  await releaseClaim(key);
  await claimOnce(key, missedForMs, debt);
}

export async function findCustomerDebt(productId: string): Promise<string | null> {
  return readClaim(owedCustomerKey(productId));
}

export async function settleCustomer(productId: string, debt?: string): Promise<void> {
  await releaseClaim(owedCustomerKey(productId), debt);
}

export async function takeReplanPlace({ campaignId, changedAt }: ReplanMessage): Promise<boolean> {
  const places = await claimPlaces([{ ...dailyPlaces, key: `engine:replan:${campaignId}` }], {
    id: changedAt,
    reuseAfterMs: 0,
  });

  return places !== null;
}

export async function isPlannedFor(product: CampaignProduct): Promise<boolean> {
  return (await readClaim(plannedForKey(product))) === planInputsHash(product);
}

export async function wasPlannedForOther(product: CampaignProduct): Promise<boolean> {
  const plannedFor = await readClaim(plannedForKey(product));
  return plannedFor !== null && plannedFor !== planInputsHash(product);
}

export async function markPlannedFor(product: CampaignProduct): Promise<void> {
  await releaseClaim(plannedForKey(product));
  await rememberPlannedFor(product);
}
