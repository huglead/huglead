import { errors, productLimits } from "@huglead/shared/constants";
import type { CampaignDto, CreatedCampaignDto } from "@huglead/shared/dtos";
import { visibleTextSchema } from "@huglead/shared/validators";
import * as z from "zod";
import { keepAlive } from "../../lib/background.js";
import { campaignService } from "../../services/index.js";
import { leadLimitStep } from "../lead-limit.js";
import { changeProduct } from "../profile/organization-product.js";
import { describeActiveCampaigns, describeSaved, isRefusal } from "./campaign-answer.js";
import { defineTool, type ToolResult } from "./define-tool.js";

const SHOW_TARGETS =
  "Show the founder whom Huglead will look for in this campaign, and ask what to correct, with update_product and this campaign_id.";
const ASK_FOR_TARGETS =
  "Huglead could not suggest whom to look for this time. Ask the founder for the job titles, industries and places of these customers and the words they use, and save them with update_product and this campaign_id.";

const NAME_TAKEN = {
  status: "name_taken",
  next_step:
    "Nothing was created, because another campaign already has this name. Ask the founder for a different one, then call create_campaign again.",
} as const;

function describeCustomer(campaign: CampaignDto) {
  return {
    ideal_customer: campaign.idealCustomer,
    target_titles: campaign.targetTitles,
    target_industries: campaign.targetIndustries,
    target_locations: campaign.targetLocations,
    target_company_types: campaign.targetCompanyTypes,
    target_company_sizes: campaign.targetCompanySizes,
    exclusions: campaign.exclusions,
    keywords: campaign.keywords,
    tracked_events: campaign.trackedEvents,
    campaign_goal: campaign.campaignGoal,
  };
}

async function describeCreated(
  organizationId: string,
  { campaign, suggested }: CreatedCampaignDto,
): Promise<ToolResult> {
  const limitStep = await leadLimitStep(organizationId);
  const showStep = suggested ? SHOW_TARGETS : ASK_FOR_TARGETS;
  const answer = { ...describeSaved(campaign), looks_for: describeCustomer(campaign), suggested };

  if (campaign.state !== "paused") {
    return {
      ...answer,
      next_step: `${showStep} ${limitStep ?? "The search starts about two minutes after the last change."}`,
    };
  }

  const { active_campaigns, text } = await describeActiveCampaigns(organizationId);
  const pauseStep = `The new campaign is paused. ${text} Ask the founder which one to pause, or whether the new one should wait. To swap them, pause that one with update_campaign, then set the new one to active with it.`;

  return {
    ...answer,
    active_campaigns,
    next_step: [showStep, pauseStep, limitStep].filter((step) => step !== null).join(" "),
  };
}

export const createCampaignTool = defineTool({
  action: "changeProduct",
  name: "create_campaign",
  title: "Create a campaign",
  description:
    "Creates a campaign: one more kind of customer for the same product, with its own targets, keywords, watched phrases and leads. Call it only when the founder wants to look for another kind of customer; to correct whom an existing campaign looks for, use update_product. Huglead suggests the targets and keywords from the company's profile, which can take a minute, and copies the goal, the tracked events, the pain points, the tone and the message templates from the first campaign. After that, each campaign has its own.",
  input: z.object({
    name: visibleTextSchema(productLimits.campaignName.MAX_LENGTH).describe(
      "A short name for this kind of customer, such as Dental clinics. No other campaign may have it.",
    ),
    ideal_customer: visibleTextSchema(productLimits.idealCustomer.MAX_LENGTH).describe(
      "Who this campaign looks for, and when they need the product most, in the founder's words.",
    ),
  }),
  hints: { readOnly: false, destructive: false },
  handler: async (
    { email, ipAddress, organizationId, userId },
    { ideal_customer: idealCustomer, name },
  ) =>
    changeProduct(organizationId, {}, async () => {
      const request = { ipAddress, user: { email, id: userId } };

      try {
        const created = await keepAlive(
          campaignService.create(organizationId, { idealCustomer, name }, request),
        );

        return await describeCreated(organizationId, created);
      } catch (err) {
        if (isRefusal(err, errors.CAMPAIGN_NAME_TAKEN)) {
          return NAME_TAKEN;
        }

        if (isRefusal(err, errors.CAMPAIGN_LIMIT_REACHED)) {
          const { campaigns } = await campaignService.listOfOrganization(organizationId);

          return {
            status: "campaign_limit_reached",
            next_step: `Nothing was created, because the organization has ${String(campaigns.length)} campaigns and can't have more. Do not try again. Tell the founder so, and offer to change a campaign they don't need, with update_campaign and update_product.`,
          };
        }

        throw err;
      }
    }),
});
