import {
  type CampaignProduct,
  type CampaignSettings,
  isOnboarding,
  type Product,
  repositories,
} from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import type { UpdateCampaignBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import {
  campaignIdsOf,
  type CampaignProductUpdate,
  type CampaignRename,
  saveCampaignProgress,
  updateCampaignProduct,
} from "../engine/campaign-product.js";
import { enqueue } from "../engine/enqueue.js";
import type { Targeting } from "../engine/messages.js";
import { isBuildStalled } from "../engine/profile/build-stalled.js";
import { holdTargetingChange, sendTargetingChange } from "../engine/targeting/send-change.js";

type CampaignSettingsBody = Omit<UpdateCampaignBody, "name">;

interface CampaignSave {
  changes: Partial<Targeting>;
  rename?: CampaignRename;
  startsBuild?: boolean;
  update: CampaignProductUpdate;
}

export async function hasNeverPaid({ id }: Product): Promise<boolean> {
  return (await repositories.engineAccess.ofProduct(id))?.hasNeverPaid === true;
}

export async function isBeingSetUp(product: Product): Promise<boolean> {
  return product.onboardingStep !== null && (await hasNeverPaid(product));
}

export function assertNotBuilding(product: CampaignProduct, isSettingUp: boolean): void {
  if (product.status === "building" && (isSettingUp || !isBuildStalled(product))) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.PRODUCT_BUILDING });
  }
}

export function toCampaignSettings({
  campaignGoal,
  exclusions,
  idealCustomer,
  keywords,
  targetCompanySizes,
  targetCompanyTypes,
  targetIndustries,
  targetLocations,
  targetTitles,
  trackedEvents,
}: CampaignSettingsBody): Partial<CampaignSettings> {
  return {
    ...(idealCustomer === undefined ? {} : { icp: idealCustomer }),
    campaignGoal,
    exclusions,
    keywords,
    targetCompanySizes,
    targetCompanyTypes,
    targetIndustries,
    targetLocations,
    targetTitles,
    trackedEvents,
  };
}

export async function saveCampaignChange(
  product: CampaignProduct,
  { changes, rename, startsBuild = false, update }: CampaignSave,
): Promise<CampaignProduct | null> {
  await holdTargetingChange(product, changes);

  const isProgress = product.status === "building" && !startsBuild;
  const save = isProgress ? saveCampaignProgress : updateCampaignProduct;

  return save(product, update, { checksVersion: true, rename });
}

export async function sendCampaignChange(
  before: CampaignProduct,
  after: CampaignProduct,
  { trackedEvents }: Pick<CampaignSettingsBody, "trackedEvents">,
): Promise<void> {
  await sendTargetingChange(before, after);

  if (trackedEvents !== undefined && isOnboarding(before)) {
    await enqueue({ type: "events.plan", ...campaignIdsOf(after) });
  }
}
