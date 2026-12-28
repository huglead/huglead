import { CampaignStatus } from "@huglead/db";
import { errors, productLimits } from "@huglead/shared/constants";
import { visibleTextSchema } from "@huglead/shared/validators";
import * as z from "zod";
import { keepAlive } from "../../lib/background.js";
import { campaignService } from "../../services/index.js";
import { leadLimitStep } from "../lead-limit.js";
import { changeProduct } from "../profile/organization-product.js";
import { describeActiveCampaigns, describeSaved, isRefusal } from "./campaign-answer.js";
import { defineTool } from "./define-tool.js";

const NAME_TAKEN = {
  status: "name_taken",
  next_step:
    "Another campaign already has this name, so this one keeps its own. Ask the founder for a different one, then make the whole call again.",
} as const;

function nextStep(status: CampaignStatus | undefined, limitStep: string | null): string {
  switch (status) {
    case undefined:
      return "Tell the founder that the campaign has its new name.";
    case "paused":
      return `Tell the founder that the campaign is paused and that its leads can still be used. ${limitStep ?? "No new ones arrive until it is resumed with update_campaign."}`;
    case "active":
      return `Tell the founder that the campaign is active. ${limitStep ?? "New leads from it arrive over the next hours."}`;
  }
}

export const updateCampaignTool = defineTool({
  action: "changeProduct",
  name: "update_campaign",
  title: "Rename, pause or resume a campaign",
  description:
    "Renames a campaign, pauses it or resumes it. A paused campaign keeps its leads and settings, and finds no new leads. Whom a campaign looks for is changed with update_product, and its watched phrases with update_tracking.",
  input: z
    .object({
      campaign_id: z.string().describe("The campaign_id from an earlier answer."),
      name: visibleTextSchema(productLimits.campaignName.MAX_LENGTH)
        .optional()
        .describe("The new name. No other campaign may have it."),
      status: z
        .enum(CampaignStatus)
        .optional()
        .describe("paused stops the search for new leads, and active starts it again."),
    })
    .refine(
      ({ name, status }) => name !== undefined || status !== undefined,
      "Give a new name or a status",
    ),
  hints: { readOnly: false, destructive: true },
  handler: async ({ organizationId }, { campaign_id: campaignId, name, status }) =>
    changeProduct(organizationId, { campaign_id: campaignId }, async ({ product }) => {
      try {
        const campaign = await keepAlive(
          campaignService.renameAndSetStatus(organizationId, product, { name, status }),
        );

        return {
          ...describeSaved(campaign),
          next_step: nextStep(status, await leadLimitStep(organizationId)),
        };
      } catch (err) {
        if (isRefusal(err, errors.CAMPAIGN_NAME_TAKEN)) {
          return NAME_TAKEN;
        }

        if (isRefusal(err, errors.ACTIVE_CAMPAIGN_LIMIT_REACHED)) {
          const { active_campaigns, text } = await describeActiveCampaigns(organizationId);

          return {
            status: "active_limit_reached",
            active_campaigns,
            next_step: `Nothing was changed. ${text} Ask the founder which one to pause, pause it with update_campaign, then make this call again.`,
          };
        }

        throw err;
      }
    }),
});
