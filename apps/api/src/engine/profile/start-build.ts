import type { CampaignProduct } from "@huglead/db";
import { type CampaignProductUpdate, updateCampaignProduct } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";
import { recordSetupFailure } from "../preview/setup-failure.js";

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
    const stopped = await updateCampaignProduct(product, { status: "needs_description", ...undo });

    if (stopped?.status === "building") {
      await recordSetupFailure(stopped, "free");
    }

    throw err;
  }
}
