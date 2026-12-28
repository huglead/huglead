import type { CampaignProduct } from "@huglead/db";
import { hashOf } from "../fingerprint.js";
import { targetLists } from "./targets.js";

export function planInputsHash(product: CampaignProduct): string {
  const { description, icp, offer, painPoints } = product;
  return hashOf([targetLists(product), offer, icp, description, painPoints]);
}

export function isPlanOutdated(planned: CampaignProduct, current: CampaignProduct): boolean {
  return planInputsHash(planned) !== planInputsHash(current);
}
