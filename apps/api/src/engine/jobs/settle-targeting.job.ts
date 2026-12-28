import { time } from "@huglead/shared/constants";
import { findCampaignProduct } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { enqueue } from "../enqueue.js";
import type { EngineMessageOf } from "../messages.js";
import { settleTargeting } from "../targeting/settle-targeting.js";
import { msUntilStill } from "../targeting/until-still.js";

const { longestWaitMs } = engineConstants.targetingChanges;

export async function settleTargetingJob(
  message: EngineMessageOf<"targeting.settle">,
): Promise<void> {
  const product = await findCampaignProduct(message.productId, message.campaignId);
  const waitMs = msUntilStill(product, message.startedAt, longestWaitMs);

  if (waitMs > 0) {
    await enqueue(message, { delaySeconds: Math.ceil(waitMs / time.ONE_SECOND) });
    return;
  }

  await settleTargeting(message);
}
