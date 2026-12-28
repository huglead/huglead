import type { CampaignProduct } from "@huglead/db";
import { type CampaignProductUpdate, updateCampaignProduct } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";

export async function startBuild(
  product: CampaignProduct,
  undo: CampaignProductUpdate = {},
): Promise<void> {
  try {
    await enqueue({
      type: "profile.build",
      productId: product.id,
      startedAt: product.rows.product.updatedAt.toISOString(),
    });
  } catch (err) {
    await updateCampaignProduct(product, { ...undo, status: "needs_description" });
    throw err;
  }
}
