import { e2e, type OnboardingStep } from "@huglead/shared/constants";
import { OrganizationProductResponseSchema, type ProductDto } from "@huglead/shared/dtos";
import type { SeedProductE2eBody } from "@huglead/shared/validators";
import type { APIRequestContext } from "@playwright/test";
import { expect } from "../fixtures";

export async function seedProductViaApi(
  ownerRequest: APIRequestContext,
  organizationId: string,
  state: SeedProductE2eBody["state"],
): Promise<void> {
  const res = await ownerRequest.put(`/api/e2e/organizations/${organizationId}/product`, {
    data: { state } satisfies SeedProductE2eBody,
    headers: { [e2e.ORGANIZATION_FIXTURE_ACCESS_HEADER]: e2e.ORGANIZATION_FIXTURE_ACCESS_VALUE },
  });

  expect(res.ok(), `seeding a product (${state}) failed: ${await res.text()}`).toBe(true);
}

export async function productOf(
  apiRequest: APIRequestContext,
  organizationId: string,
): Promise<Omit<ProductDto, "version"> | null> {
  const response = await apiRequest.get(`/api/organizations/${organizationId}/product`);
  expect(response.ok(), `reading the product failed: ${await response.text()}`).toBe(true);

  const { data } = OrganizationProductResponseSchema.parse(await response.json());

  if (data === null) {
    return null;
  }

  const { version: _version, ...product } = data;
  return product;
}

export async function expectSavedStep(
  apiRequest: APIRequestContext,
  organizationId: string,
  step: OnboardingStep,
): Promise<void> {
  await expect
    .poll(async () => (await productOf(apiRequest, organizationId))?.onboardingStep)
    .toBe(step);
}
