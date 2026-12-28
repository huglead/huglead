import { e2e, type OnboardingStep } from "@huglead/shared/constants";
import {
  CampaignListResponseSchema,
  OrganizationProductResponseSchema,
  type CampaignDto,
  type ProductDto,
} from "@huglead/shared/dtos";
import type { SeedCampaignE2eBody, SeedProductE2eBody } from "@huglead/shared/validators";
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

export async function seedCampaignViaApi(
  ownerRequest: APIRequestContext,
  organizationId: string,
  campaign: SeedCampaignE2eBody,
): Promise<void> {
  const res = await ownerRequest.put(`/api/e2e/organizations/${organizationId}/campaigns`, {
    data: campaign,
    headers: { [e2e.ORGANIZATION_FIXTURE_ACCESS_HEADER]: e2e.ORGANIZATION_FIXTURE_ACCESS_VALUE },
  });

  expect(res.ok(), `seeding the campaign ${campaign.name} failed: ${await res.text()}`).toBe(true);
}

export async function campaignsOf(
  apiRequest: APIRequestContext,
  organizationId: string,
): Promise<CampaignDto[]> {
  const response = await apiRequest.get(`/api/organizations/${organizationId}/campaigns`);
  expect(response.ok(), `reading the campaigns failed: ${await response.text()}`).toBe(true);

  return CampaignListResponseSchema.parse(await response.json()).data.campaigns;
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
