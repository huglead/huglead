import type { CampaignProduct } from "@huglead/db";
import {
  type CampaignProductUpdate,
  findCampaignProduct,
  saveCampaignProgress,
} from "../campaign-product.js";

const SAVE_TRIES = 10;

interface SavedBuild<Changes> {
  product: CampaignProduct;
  written: Changes;
}

function buildOf({ rows }: CampaignProduct): number {
  return rows.product.updatedAt.getTime();
}

// Somebody's save during a stalled build changes only the version; a newer build changes `updatedAt`.
export async function saveBuild<Changes extends CampaignProductUpdate>(
  read: CampaignProduct,
  changesFor: (current: CampaignProduct) => Changes,
  save = saveCampaignProgress,
): Promise<SavedBuild<Changes> | null> {
  let current = read;

  for (let attempt = 0; attempt < SAVE_TRIES; attempt += 1) {
    const written = changesFor(current);
    const product = await save(current, written, { checksVersion: true });

    if (product !== null) {
      return { product, written };
    }

    const latest = await findCampaignProduct(read.id, read.campaignId);

    if (latest === null || buildOf(latest) !== buildOf(read)) {
      return null;
    }

    current = latest;
  }

  throw new Error(`The profile of product ${read.id} kept changing`);
}
