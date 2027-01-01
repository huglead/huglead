import { type ProductCreate, repositories } from "@huglead/db";
import { defaultTrackedEvents } from "@huglead/shared/constants";
import { reportFailure } from "./report-failure.js";

export async function createProductIfNone(product: ProductCreate): Promise<boolean> {
  const { id, organizationId } = product;
  const isCreated = await repositories.product.createIfOrganizationHasNone(product);

  if (isCreated) {
    await reportFailure(
      "product_first_events",
      () => repositories.campaign.saveFirstTrackedEvents(id, defaultTrackedEvents),
      { organizationId, productId: id },
    );
  }

  return isCreated;
}
