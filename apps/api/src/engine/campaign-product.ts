import {
  type Campaign,
  type CampaignIds,
  type CampaignProduct,
  type CampaignSettings,
  isOnboarding,
  type Product,
  productOfCampaign,
  type ProductUpdate,
  repositories,
} from "@huglead/db";
import { askAgainForAdded } from "./profile/x-accounts-not-found.js";

export type CampaignProductUpdate = Partial<CampaignSettings> & ProductUpdate;

export interface CampaignRename {
  name: string;
  otherNames: readonly string[];
}

interface SaveOptions {
  checksVersion?: boolean;
  rename?: CampaignRename;
}

interface SeenRow {
  id: string;
  updatedAt: Date;
  version?: number;
}

function splitSettings<T extends Partial<CampaignSettings>>({
  campaignGoal,
  exclusions,
  icp,
  keywords,
  keywordSuggestions,
  messageMode,
  painPoints,
  targetCompanySizes,
  targetCompanyTypes,
  targetIndustries,
  targetLocations,
  targetTitles,
  tone,
  trackedEvents,
  voice,
  ...facts
}: T) {
  return {
    facts,
    settings: {
      campaignGoal,
      exclusions,
      icp,
      keywords,
      keywordSuggestions,
      messageMode,
      painPoints,
      targetCompanySizes,
      targetCompanyTypes,
      targetIndustries,
      targetLocations,
      targetTitles,
      tone,
      trackedEvents,
      voice,
    } satisfies Record<keyof CampaignSettings, unknown>,
  };
}

function hasChanges(changes: object): boolean {
  return Object.values(changes).some((value) => value !== undefined);
}

export function productRowOf(product: CampaignProduct | Product): Product {
  return "rows" in product ? product.rows.product : product;
}

export function campaignIdsOf({
  campaignId,
  id: productId,
}: Pick<CampaignProduct, "campaignId" | "id">): CampaignIds {
  return { campaignId, productId };
}

export async function findCampaignProduct(
  productId: string,
  campaignId: string = productId,
): Promise<CampaignProduct | null> {
  const [product, campaign] = await Promise.all([
    repositories.product.findById(productId),
    repositories.campaign.findById(campaignId),
  ]);

  return product === null || campaign === null ? null : productOfCampaign(product, campaign);
}

export async function listCampaignsOfOrganization(
  organizationId: string,
): Promise<CampaignProduct[]> {
  const [product, campaigns] = await Promise.all([
    repositories.product.findByOrganizationId(organizationId),
    repositories.campaign.listByOrganizationId(organizationId),
  ]);

  return product === null ? [] : campaigns.map((campaign) => productOfCampaign(product, campaign));
}

export function firstCampaignOf(campaigns: readonly CampaignProduct[]): CampaignProduct | null {
  return campaigns.find(({ campaignId, id }) => campaignId === id) ?? null;
}

export function campaignWithId(
  campaigns: readonly CampaignProduct[],
  id: string | undefined,
): CampaignProduct | null {
  return campaigns.find(({ campaignId }) => campaignId === id) ?? null;
}

export async function findFirstCampaignProduct(
  organizationId: string,
): Promise<CampaignProduct | null> {
  return firstCampaignOf(await listCampaignsOfOrganization(organizationId));
}

export async function findCampaignOfOrganization(
  organizationId: string,
  campaignId: string,
): Promise<CampaignProduct | null> {
  const [product, campaign] = await Promise.all([
    repositories.product.findByOrganizationId(organizationId),
    repositories.campaign.findOfOrganization(organizationId, campaignId),
  ]);

  return product === null || campaign === null ? null : productOfCampaign(product, campaign);
}

async function campaignProductsOf(product: Product): Promise<CampaignProduct[]> {
  const campaigns = await repositories.campaign.listByProductId(product.id);
  return campaigns.map((campaign) => productOfCampaign(product, campaign));
}

export async function listCampaignProducts(productId: string): Promise<CampaignProduct[]> {
  const product = await repositories.product.findById(productId);
  return product === null ? [] : campaignProductsOf(product);
}

export async function otherCampaignsOf({
  campaignId,
  rows,
}: Pick<CampaignProduct, "campaignId" | "rows">): Promise<CampaignProduct[]> {
  const products = await campaignProductsOf(rows.product);
  return products.filter((other) => other.campaignId !== campaignId);
}

export async function isOnlyCampaign(product: CampaignProduct): Promise<boolean> {
  return (await otherCampaignsOf(product)).length === 0;
}

export async function unwrittenCustomer(
  product: CampaignProduct,
): Promise<Partial<Pick<CampaignProduct, "icp" | "offer">>> {
  return { offer: "", ...((await isOnlyCampaign(product)) ? { icp: "" } : {}) };
}

function seenRows(
  { campaign, product }: CampaignProduct["rows"],
  checksVersion: boolean,
): { campaign: SeenRow; product: SeenRow } {
  const seen = ({ id, updatedAt, version }: Campaign | Product): SeenRow => ({
    id,
    updatedAt,
    version: checksVersion ? version : undefined,
  });

  return { campaign: seen(campaign), product: seen(product) };
}

async function saveRows(
  method: "saveProgress" | "updateIfUnchanged",
  { rows }: Pick<CampaignProduct, "rows">,
  changes: CampaignProductUpdate,
  { checksVersion = false, rename }: SaveOptions = {},
): Promise<CampaignProduct | null> {
  const { facts, settings } = splitSettings(changes);
  const ofCampaign = { ...settings, name: rename?.name };
  const seen = seenRows(rows, checksVersion);
  const hasNewSettings = hasChanges(ofCampaign);
  const isProgress = method === "saveProgress";
  const isSettingUp = rows.product.status === "building" || isOnboarding(rows.product);

  const campaign = hasNewSettings
    ? await repositories.campaign[method](
        rows.campaign,
        ofCampaign,
        rename === undefined
          ? { product: seen.product, version: seen.campaign.version }
          : { otherNames: rename.otherNames, product: rows.product },
      )
    : rows.campaign;

  if (campaign === null) {
    return null;
  }

  if (!hasChanges(facts) && (isProgress || (hasNewSettings && !isSettingUp))) {
    return productOfCampaign(rows.product, campaign);
  }

  const { id, updatedAt, version } = campaign;
  const saved = { id, updatedAt, version: isProgress ? undefined : version };
  const product = await repositories.product[method](rows.product, facts, {
    campaign: hasNewSettings ? saved : seen.campaign,
    version: seen.product.version,
  });

  if (product !== null) {
    await askAgainForAdded(rows.product, product);
    return productOfCampaign(product, campaign);
  }

  if (hasNewSettings) {
    await repositories.campaign.undo(campaign, ofCampaign, rows.campaign);
  }

  return null;
}

export async function updateCampaignProduct(
  seen: Pick<CampaignProduct, "rows">,
  changes: CampaignProductUpdate,
  options?: SaveOptions,
): Promise<CampaignProduct | null> {
  return saveRows("updateIfUnchanged", seen, changes, options);
}

export async function saveCampaignProgress(
  seen: Pick<CampaignProduct, "rows">,
  changes: CampaignProductUpdate,
  options?: SaveOptions,
): Promise<CampaignProduct | null> {
  return saveRows("saveProgress", seen, changes, options);
}
