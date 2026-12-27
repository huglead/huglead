import type { Product } from "@huglead/db";
import { engineConstants } from "../constants.js";

const { quietMs } = engineConstants.targetingChanges;

export function msUntilStill(
  product: Pick<Product, "updatedAt"> | null,
  firstChangeAt: string,
  longestWaitMs: number,
): number {
  if (product === null) {
    return 0;
  }

  const stillAt = product.updatedAt.getTime() + quietMs;
  const latestAt = Date.parse(firstChangeAt) + longestWaitMs;

  return Math.max(Math.min(stillAt, latestAt) - Date.now(), 0);
}
