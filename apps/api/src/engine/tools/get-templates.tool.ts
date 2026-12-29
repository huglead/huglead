import {
  type CampaignProduct,
  MessageChannel,
  type MessageTemplate,
  repositories,
} from "@huglead/db";
import * as z from "zod";
import { draftingConstants, templatePlaceholders } from "../drafting/constants.js";
import { savedTemplateText, usesOwnTemplate } from "../drafting/own-template.js";
import {
  campaignIdSchema,
  chooseCampaign,
  chosenCampaignOf,
  meantCampaigns,
  NO_PRODUCT,
  productIdSchema,
} from "../profile/organization-product.js";
import { defineTool } from "./define-tool.js";
import { describeTemplate } from "./template-answer.js";

const STILL_READING =
  "The product has no templates yet, because its website is still being read: call get_product to see how far it is.";
const WRITES_OWN =
  "writes with `own_template`: their own words, the same for every channel, where Huglead fills in the variables and never guesses. The `templates` below only guide Huglead when it writes itself, so do not use them now. The founder changes this in Huglead: under Campaigns, open the campaign and choose Messages.";
const SHOW_AND_CHANGE =
  "Show the founder the template they want to change, and change it with update_template. Huglead does not follow a template whose `in_use` is false: it writes each of those messages for that person alone.";
const NAME_CAMPAIGN = "Give update_template the campaign_id of the campaign they mean.";

interface CampaignTemplates {
  own_template: string | null;
  templates: Array<ReturnType<typeof describeTemplate>>;
}

interface NamedTemplates extends CampaignTemplates {
  name: string;
}

function templatesOf(
  product: CampaignProduct,
  stored: readonly MessageTemplate[],
): CampaignTemplates {
  const ofCampaign = stored.filter(({ campaignId }) => campaignId === product.campaignId);

  return {
    own_template: usesOwnTemplate(product, ofCampaign) ? savedTemplateText(ofCampaign) : null,
    templates: Object.values(MessageChannel).flatMap((channel) =>
      ofCampaign.filter((template) => template.channel === channel).map(describeTemplate),
    ),
  };
}

function nextStep({ own_template: ownTemplate, templates }: CampaignTemplates): string {
  if (ownTemplate !== null) {
    return `The founder ${WRITES_OWN}`;
  }

  return templates.length === 0 ? STILL_READING : SHOW_AND_CHANGE;
}

function nextStepOfAll(campaigns: readonly NamedTemplates[]): string {
  const writing = campaigns.filter(({ own_template: ownTemplate }) => ownTemplate !== null);

  if (writing.length === 0) {
    return campaigns.every(({ templates }) => templates.length === 0)
      ? STILL_READING
      : `${SHOW_AND_CHANGE} ${NAME_CAMPAIGN}`;
  }

  const names = new Intl.ListFormat("en-GB").format(writing.map(({ name }) => `"${name}"`));
  const ownStep = `In ${names}, the founder ${WRITES_OWN}`;

  return writing.length === campaigns.length
    ? ownStep
    : `${ownStep} In every other campaign: ${SHOW_AND_CHANGE} ${NAME_CAMPAIGN}`;
}

export const getTemplatesTool = defineTool({
  action: "readMessages",
  name: "get_templates",
  title: "Get the message templates",
  description:
    "Gives the message templates, one per channel: `reply` is a public answer under the post, `direct` a private message, `email` an email. Huglead follows a template once the founder has set it (`in_use`); before that, it writes each message freely and the template is only a suggestion. An empty `text` means that only the instructions count. `text` is the message with placeholders in braces, such as {signal}, and `instructions` tell the writer about style. `placeholders` explains the only placeholders there are, and `limits` says how many characters each field may have. `own_template` is null unless the founder writes every message with their own template instead. Each campaign has its own: with several campaigns it gives those of every one under `campaigns`, or of the one in `campaign_id`. Call it before update_template, which takes the `version` of the template it changes, or to write a message yourself for a lead that has none.",
  input: z.object({
    product_id: productIdSchema,
    campaign_id: campaignIdSchema,
  }),
  hints: { readOnly: true, destructive: false },
  handler: async ({ organizationId }, input) => {
    const [choice, stored] = await Promise.all([
      chooseCampaign(organizationId, input),
      repositories.messageTemplate.listByOrganizationId(organizationId),
    ]);

    if (choice === null) {
      return NO_PRODUCT;
    }

    const { isOpen, product } = choice;
    const named = { product_id: product.id, name: product.name };
    const chosen = templatesOf(product, stored);
    const campaigns = meantCampaigns(choice).map((campaign) => ({
      campaign_id: campaign.campaignId,
      name: campaign.rows.campaign.name,
      ...templatesOf(campaign, stored),
    }));

    return {
      status: "found",
      products: [
        isOpen ? { ...named, campaigns } : { ...named, ...chosenCampaignOf(choice), ...chosen },
      ],
      placeholders: templatePlaceholders,
      limits: {
        text: draftingConstants.templateMaxLength,
        instructions: draftingConstants.instructionsMaxLength,
      },
      next_step: isOpen ? nextStepOfAll(campaigns) : nextStep(chosen),
    };
  },
});
