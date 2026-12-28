import { settledValue } from "@huglead/async-utils";
import type { CampaignProduct } from "@huglead/db";
import { saveCampaignProgress, updateCampaignProduct } from "../campaign-product.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import {
  describeProduct,
  findBuilding,
  isStillCurrent,
  type ProfileChanges,
} from "../profile/store-profile.js";
import { areTargetsWritten, writeTargets, writeWords } from "../profile/write-customer.js";
import { writeProfile } from "../profile/write-profile.js";
import { withSecondTry } from "../vendor-error.js";

interface DescribedProduct {
  product: CampaignProduct;
  unsaved: Partial<ProfileChanges>;
}

async function describeFirst(product: CampaignProduct): Promise<DescribedProduct | null> {
  if (product.offer !== "" && product.icp !== "") {
    return { product, unsaved: {} };
  }

  const changes = await describeProduct(product, (...input) =>
    withSecondTry(() => writeProfile(...input)),
  );

  if (changes === null) {
    if (await isStillCurrent(product)) {
      throw new Error("The description does not say what the product does or who it is for");
    }

    return null;
  }

  const isRenewal = product.keywordSuggestions.length > 0;

  if (isRenewal) {
    const isCurrent = await isStillCurrent(product);
    return isCurrent ? { product: { ...product, ...changes }, unsaved: changes } : null;
  }

  const saved = await saveCampaignProgress(product, changes);
  return saved === null ? null : { product: saved, unsaved: {} };
}

async function storeTargets(product: CampaignProduct): Promise<CampaignProduct | null> {
  return areTargetsWritten(product)
    ? product
    : saveCampaignProgress(product, await writeTargets(product));
}

async function writeCustomer(found: CampaignProduct): Promise<void> {
  const described = await describeFirst(found);

  if (described === null) {
    return;
  }

  const { product, unsaved } = described;
  const [targets, words] = await Promise.allSettled([storeTargets(product), writeWords(product)]);
  const stored = settledValue(targets);
  const changes = { ...unsaved, ...settledValue(words), status: "ready" } as const;

  if (stored !== null) {
    await updateCampaignProduct(stored, changes);
  }
}

export async function writeCustomerJob({
  productId,
  startedAt,
}: EngineMessageOf<"customer.write">): Promise<void> {
  const found = await findBuilding(productId, startedAt);

  if (found === null) {
    return;
  }

  try {
    await writeCustomer(found);
  } catch (err) {
    await updateCampaignProduct(found, { status: "ready" });

    if (!isMissingKey(err)) {
      throw err;
    }

    await reportMissingKey("OPENROUTER_API_KEY");
  }
}
