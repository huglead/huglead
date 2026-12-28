import {
  type Campaign,
  type CampaignProduct,
  type CampaignSettings,
  isOnboarding,
  type Product,
  productOfCampaign,
  type ProductUpdate,
  repositories,
} from "@huglead/db";

export type CampaignProductUpdate = Partial<CampaignSettings> & ProductUpdate;

interface SaveOptions {
  checksVersion?: boolean;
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
  targetCompanySizes,
  targetCompanyTypes,
  targetIndustries,
  targetLocations,
  targetTitles,
  trackedEvents,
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
      targetCompanySizes,
      targetCompanyTypes,
      targetIndustries,
      targetLocations,
      targetTitles,
      trackedEvents,
    } satisfies Record<keyof CampaignSettings, unknown>,
  };
}

function hasChanges(changes: object): boolean {
  return Object.values(changes).some((value) => value !== undefined);
}

export function productRowOf(product: CampaignProduct | Product): Product {
  return "rows" in product ? product.rows.product : product;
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

export async function findFirstCampaignProduct(
  organizationId: string,
): Promise<CampaignProduct | null> {
  const [product, campaigns] = await Promise.all([
    repositories.product.findByOrganizationId(organizationId),
    repositories.campaign.listByOrganizationId(organizationId),
  ]);
  const first = campaigns.find(({ id }) => id === product?.id);

  return product === null || first === undefined ? null : productOfCampaign(product, first);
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

export async function updateCampaignProduct(
  { rows }: Pick<CampaignProduct, "rows">,
  changes: CampaignProductUpdate,
  { checksVersion = false }: SaveOptions = {},
): Promise<CampaignProduct | null> {
  const { facts, settings } = splitSettings(changes);
  const seen = seenRows(rows, checksVersion);
  const hasNewSettings = hasChanges(settings);
  const isSettingUp = rows.product.status === "building" || isOnboarding(rows.product);

  const campaign = hasNewSettings
    ? await repositories.campaign.updateIfUnchanged(rows.campaign, settings, {
        product: seen.product,
        version: seen.campaign.version,
      })
    : rows.campaign;

  if (campaign === null) {
    return null;
  }

  if (hasNewSettings && !hasChanges(facts) && !isSettingUp) {
    return productOfCampaign(rows.product, campaign);
  }

  const product = await repositories.product.updateIfUnchanged(rows.product, facts, {
    campaign: hasNewSettings ? campaign : seen.campaign,
    version: seen.product.version,
  });

  if (product !== null) {
    return productOfCampaign(product, campaign);
  }

  if (hasNewSettings) {
    await repositories.campaign.undo(campaign, settings, rows.campaign);
  }

  return null;
}

export async function saveCampaignProgress(
  { rows }: Pick<CampaignProduct, "rows">,
  changes: CampaignProductUpdate,
  { checksVersion = false }: SaveOptions = {},
): Promise<boolean> {
  const { facts, settings } = splitSettings(changes);
  const seen = seenRows(rows, checksVersion);
  const hasNewSettings = hasChanges(settings);

  const campaign = hasNewSettings
    ? await repositories.campaign.saveProgress(rows.campaign, settings, {
        product: seen.product,
        version: seen.campaign.version,
      })
    : rows.campaign;

  if (campaign === null || !hasChanges(facts)) {
    return campaign !== null;
  }

  const isStored = await repositories.product.saveProgress(rows.product, facts, {
    campaign: hasNewSettings ? { id: campaign.id, updatedAt: campaign.updatedAt } : seen.campaign,
    version: seen.product.version,
  });

  if (!isStored && hasNewSettings) {
    await repositories.campaign.undo(campaign, settings, rows.campaign);
  }

  return isStored;
}
