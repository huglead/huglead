import { type CampaignProduct, repositories } from "@huglead/db";
import { campaignIdsOf } from "./campaign-product.js";
import { enqueue } from "./enqueue.js";
import { ownSearches } from "./profile/own-searches.js";
import { gradeStoredPosts } from "./profile/start-searches.js";
import { sendMissedChanges } from "./targeting/missed-changes.js";

export async function continueCampaign(
  product: CampaignProduct,
  settleChanges: () => Promise<boolean>,
): Promise<void> {
  const ids = campaignIdsOf(product);

  await gradeStoredPosts(
    product,
    await repositories.productQuery.listByCampaignId(ids.campaignId),
    "campaign",
  );
  const isPlanned = await settleChanges();

  if (!isPlanned && product.trackedEvents !== null) {
    await enqueue({ type: "events.plan", ...ids });
  }

  if (ownSearches(product).length > 0) {
    await enqueue({ type: "accounts.sync", productId: ids.productId });
  }

  await sendMissedChanges(product, new Date());
}
