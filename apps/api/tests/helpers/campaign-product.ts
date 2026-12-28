import { type CampaignProduct, type Prisma, prisma } from "@huglead/db";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { findCampaignProduct } from "../../src/engine/campaign-product.js";

function splitColumns<T extends Prisma.ProductUncheckedUpdateInput>({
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
    },
  };
}

export async function storedProduct(id: string, campaignId: string = id): Promise<CampaignProduct> {
  const product = await findCampaignProduct(id, campaignId);
  assert.ok(product !== null);

  return product;
}

export async function createProduct(
  data: Omit<Prisma.ProductUncheckedCreateInput, "exclusions"> &
    Pick<Prisma.ProductUncheckedUpdateInput, "exclusions">,
): Promise<CampaignProduct> {
  const { facts, settings } = splitColumns(data);
  const { id, updatedAt } = await prisma.product.create({ data: { ...facts, exclusions: [] } });
  await prisma.campaign.update({ where: { id }, data: { ...settings, updatedAt } });

  return storedProduct(id);
}

export async function addCampaign(
  { id: productId, organizationId }: Pick<CampaignProduct, "id" | "organizationId">,
  data: Partial<Prisma.CampaignUncheckedCreateInput> = {},
): Promise<CampaignProduct> {
  const now = new Date();
  const { id } = await prisma.campaign.create({
    data: {
      organizationId,
      productId,
      name: randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...data,
    },
  });

  return storedProduct(productId, id);
}

export async function changeProduct(
  id: string,
  data: Prisma.ProductUncheckedUpdateInput,
): Promise<CampaignProduct> {
  const { facts, settings } = splitColumns(data);
  const { updatedAt } = await prisma.product.update({ where: { id }, data: facts });
  await prisma.campaign.update({ where: { id }, data: { ...settings, updatedAt } });

  return storedProduct(id);
}
