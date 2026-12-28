import type { CampaignProduct } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";
import {
  findCampaignOfOrganization,
  findFirstCampaignProduct,
} from "../engine/campaign-product.js";

export async function findRequestedCampaign(
  organizationId: string,
  campaignId?: string,
): Promise<CampaignProduct | null> {
  if (campaignId === undefined) {
    return findFirstCampaignProduct(organizationId);
  }

  const product = await findCampaignOfOrganization(organizationId, campaignId);

  if (product === null) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return product;
}
