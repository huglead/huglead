import type { Campaign } from "@huglead/db";
import { CampaignStatus } from "@huglead/storage-values";
import * as z from "zod";
import { defaultTrackedEvents } from "../constants/product.constant.js";
import { ProductSchema } from "./product.dto.js";

const CampaignStateSchema = z.enum(["active", "paused", "starting"]);
const StoredCampaignGoalSchema = ProductSchema.shape.campaignGoal.catch(null);

export type CampaignState = z.infer<typeof CampaignStateSchema>;

export const CampaignSchema = ProductSchema.pick({
  id: true,
  name: true,
  idealCustomer: true,
  targetTitles: true,
  targetIndustries: true,
  targetLocations: true,
  targetCompanyTypes: true,
  targetCompanySizes: true,
  exclusions: true,
  keywords: true,
  keywordSuggestions: true,
  trackedEvents: true,
  campaignGoal: true,
  version: true,
  createdAt: true,
}).extend({
  state: CampaignStateSchema,
  leadCount: z.int().nonnegative(),
});

export type CampaignDto = z.infer<typeof CampaignSchema>;

export const CampaignResponseSchema = z.object({
  success: z.literal(true),
  data: CampaignSchema,
});

export type CampaignResponse = z.infer<typeof CampaignResponseSchema>;

export const CampaignListSchema = z.object({
  campaigns: z.array(CampaignSchema),
  activeLimit: z.int().positive().nullable(),
});

export type CampaignListDto = z.infer<typeof CampaignListSchema>;

export const CampaignListResponseSchema = z.object({
  success: z.literal(true),
  data: CampaignListSchema,
});

export type CampaignListResponse = z.infer<typeof CampaignListResponseSchema>;

interface CampaignFindings {
  hasSearches: boolean;
  leadCount: number;
}

function stateOf({ status }: Campaign, hasSearches: boolean): CampaignState {
  if (status === CampaignStatus.paused) {
    return "paused";
  }

  return hasSearches ? "active" : "starting";
}

export function toCampaignDto(
  campaign: Campaign,
  { hasSearches, leadCount }: CampaignFindings,
): CampaignDto {
  return {
    id: campaign.id,
    name: campaign.name,
    state: stateOf(campaign, hasSearches),
    idealCustomer: campaign.icp,
    targetTitles: campaign.targetTitles,
    targetIndustries: campaign.targetIndustries,
    targetLocations: campaign.targetLocations,
    targetCompanyTypes: campaign.targetCompanyTypes,
    targetCompanySizes: campaign.targetCompanySizes,
    exclusions: campaign.exclusions,
    keywords: campaign.keywords,
    keywordSuggestions: campaign.keywordSuggestions,
    trackedEvents: campaign.trackedEvents ?? [...defaultTrackedEvents],
    campaignGoal: StoredCampaignGoalSchema.parse(campaign.campaignGoal),
    leadCount,
    version: campaign.version,
    createdAt: campaign.createdAt.toISOString(),
  };
}
