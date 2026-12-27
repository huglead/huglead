import type { Product } from "@huglead/db";
import { hashOf } from "../fingerprint.js";
import { targetLists } from "./targets.js";

export function planInputsHash(product: Product): string {
  const { description, icp, offer, painPoints } = product;
  return hashOf([targetLists(product), offer, icp, description, painPoints]);
}

export function isPlanOutdated(planned: Product, current: Product): boolean {
  return planInputsHash(planned) !== planInputsHash(current);
}
