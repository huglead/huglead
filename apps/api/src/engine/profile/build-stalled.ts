import type { Product } from "@huglead/db";
import { productRowOf } from "../campaign-product.js";
import { profileConstants } from "./constants.js";

export function isBuildStalled(product: Product): boolean {
  const { status, updatedAt } = productRowOf(product);

  return (
    status === "building" &&
    Date.now() - updatedAt.getTime() >= profileConstants.buildStalledAfterMs
  );
}

export function needsDescription(product: Product): boolean {
  return product.status === "needs_description" || isBuildStalled(product);
}
