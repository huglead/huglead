import { productLimits } from "@huglead/shared/constants";
import type { CampaignDto, CampaignListDto } from "@huglead/shared/dtos";
import { requiredTextSchema } from "./company-profile-form";

const CAMPAIGN_PARAM = "campaign";

export const IdealCustomerSchema = requiredTextSchema(
  productLimits.idealCustomer.MAX_LENGTH,
  "An empty text isn't saved. Describe who needs this most.",
);

interface PausedCampaignContext {
  canManage: boolean;
  isStoppedAnyway: boolean;
}

export function requestedCampaignId(params: Pick<URLSearchParams, "get">): string | null {
  return params.get(CAMPAIGN_PARAM);
}

export function campaignHref(path: string, campaignId: string | null): string {
  return campaignId === null
    ? path
    : `${path}?${new URLSearchParams({ [CAMPAIGN_PARAM]: campaignId }).toString()}`;
}

export function chosenCampaign(
  campaigns: readonly CampaignDto[],
  requestedId: string | null,
): CampaignDto | null {
  return campaigns.find(({ id }) => id === requestedId) ?? campaigns[0] ?? null;
}

export function withCampaign(
  list: CampaignListDto,
  campaignId: string,
  change: (campaign: CampaignDto) => CampaignDto,
): CampaignListDto {
  return {
    ...list,
    campaigns: list.campaigns.map((campaign) =>
      campaign.id === campaignId ? change(campaign) : campaign,
    ),
  };
}

export function pausedCampaignText({ canManage, isStoppedAnyway }: PausedCampaignContext): string {
  if (!canManage) {
    return "This campaign is paused.";
  }

  return isStoppedAnyway
    ? "This campaign is also paused. Changes wait until you resume it."
    : "This campaign is paused. Changes are saved and used when you resume it.";
}
