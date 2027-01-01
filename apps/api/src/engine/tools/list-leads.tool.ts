import {
  type CampaignProduct,
  LeadStatus,
  type LeadWithContext,
  type MessageTemplate,
  type Product,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { ownTemplatesOf } from "../drafting/own-template.js";
import { topGradeOf } from "../lead-facts.js";
import { leadLimitStep } from "../lead-limit.js";
import { type MessagesInUse, messagesInUseOf } from "../lead-messages.js";
import { leadsFound } from "../leads-found.js";
import { setupIssueOf } from "../preview/setup-failure.js";
import { profileConstants } from "../profile/constants.js";
import {
  askWithReason,
  campaignIdSchema,
  chooseCampaign,
  meantCampaigns,
  NO_PRODUCT,
  pausedStepOf,
  productIdSchema,
  SETUP_DELAYED_STEP,
} from "../profile/organization-product.js";
import { areFirstSearchesRunning } from "../profile/searches.js";
import { defineTool, type ToolResult } from "./define-tool.js";
import { describeFewLeads } from "./few-leads.js";
import {
  describeLead,
  describeMessages,
  describeSignal,
  LEAD_FIELDS_NOTE,
  LEADS_IN_PREPARATION,
} from "./lead-answer.js";

const EXCERPT_MAX_LENGTH = 500;

const EARLIER_LEADS = "earlier leads exist, and list_leads without days and skip shows them.";

const BEING_PREPARED =
  "Tell the founder that leads are being prepared, and call list_leads again in a minute.";

const NOTHING_NEW =
  "Tell the founder that nothing is new and that Huglead keeps searching, and check again tomorrow";

const NOTHING_NEW_YET =
  "Tell the founder that nothing is new yet and that more searches are running, and call list_leads again in two minutes";
const MORE_SEARCHES =
  "Also say that more searches are running, and call list_leads again in two minutes for more.";

const ASK_WHAT_HAPPENED =
  "Ask the founder what has happened with these leads since, and record it with record_outcomes.";
const NOTHING_LEFT = "There is nothing left to do for these leads.";

const FOUND_STEPS: Record<LeadStatus, string> = {
  new: "Tell the founder that Huglead is still looking these people up, and call list_leads again in a minute.",
  ready:
    "Show the founder each lead with its link and why now, and ask whom they want to contact. Call get_lead for those leads only: Huglead writes the message when a lead has none yet. Call get_playbook before sending the first one, and record_outcomes after sending.",
  contacted: ASK_WHAT_HAPPENED,
  replied: ASK_WHAT_HAPPENED,
  meeting: ASK_WHAT_HAPPENED,
  won: NOTHING_LEFT,
  rejected: NOTHING_LEFT,
  hidden:
    "Tell the founder that these people work at their own company, at a competitor or at a company they exclude, do not match who they look for, or have a throwaway or suspended Reddit account, so Huglead writes no messages for them. All but those with such an account come back when what the founder looks for or excludes, or who competes, changes and they fit.",
};

interface Situation {
  campaigns: readonly CampaignProduct[];
  counts: Record<LeadStatus, number>;
  found: boolean;
  product: Product;
  searching: boolean;
  status: LeadStatus;
  stoppedStep: string | null;
  organizationId: string;
}

function bestMessage(
  lead: LeadWithContext,
  { bestChannel, messages }: MessagesInUse,
  templates: readonly MessageTemplate[],
) {
  const described = describeMessages(lead, messages, templates);
  const best = described.find(({ channel }) => channel === bestChannel) ?? described[0];

  return best === undefined
    ? null
    : { ...best, why_channel: best.channel === lead.channel ? lead.channelReason : null };
}

function isShortOfLeads({ counts, product, status }: Situation): boolean {
  return (
    status === "ready" &&
    leadsFound(counts) < profileConstants.leadGoal &&
    product.status === "ready"
  );
}

function describeStopped(situation: Situation, stoppedStep: string): ToolResult {
  const { counts, found, status } = situation;

  if (found) {
    const step = FOUND_STEPS[status];

    return {
      status: "found",
      next_step: isShortOfLeads(situation) ? `${step} ${stoppedStep}` : step,
    };
  }

  if (counts[status] > 0) {
    return {
      status: "no_leads",
      next_step: `Tell the founder that nothing is new; ${EARLIER_LEADS} ${stoppedStep}`,
    };
  }

  return status === "ready" && counts.new > 0
    ? { ...LEADS_IN_PREPARATION, next_step: `${BEING_PREPARED} ${stoppedStep}` }
    : { status: "no_leads", next_step: stoppedStep };
}

async function describeSituation(situation: Situation): Promise<ToolResult> {
  const { campaigns, counts, found, organizationId, product, searching, status, stoppedStep } =
    situation;

  if (stoppedStep !== null) {
    return describeStopped(situation, stoppedStep);
  }

  const issue = found ? null : await setupIssueOf(product);

  if (issue === "delayed") {
    return { status: "no_leads", next_step: SETUP_DELAYED_STEP };
  }

  if (!found && product.status === "needs_description") {
    return { status: "no_leads", next_step: askWithReason(product, issue) };
  }

  const people = leadsFound(counts);
  const building = product.status === "building";
  const shortOfLeads = isShortOfLeads(situation);
  const moreComing = shortOfLeads && searching;
  const fewLeads =
    shortOfLeads && !searching
      ? await describeFewLeads({ campaigns, counts, organizationId })
      : null;

  if (fewLeads?.isOnlyStarting) {
    return describeStopped(situation, fewLeads.step);
  }

  const few = fewLeads === null ? "" : ` ${fewLeads.step}`;

  if (found) {
    return {
      status: "found",
      next_step: `${FOUND_STEPS[status]}${moreComing ? ` ${MORE_SEARCHES}` : few}`,
    };
  }

  if (counts[status] > 0) {
    return {
      status: "no_leads",
      next_step: `${moreComing ? NOTHING_NEW_YET : NOTHING_NEW}; ${EARLIER_LEADS}${few}`,
    };
  }

  if (building) {
    return {
      ...LEADS_IN_PREPARATION,
      next_step:
        "Tell the founder that Huglead is still writing the profile, and call list_leads again in a minute.",
    };
  }

  if (status === "ready" && counts.new > 0) {
    return {
      ...LEADS_IN_PREPARATION,
      next_step: `${BEING_PREPARED}${few}`,
    };
  }

  if (status === "ready" && searching) {
    return {
      ...LEADS_IN_PREPARATION,
      next_step:
        "Tell the founder that searches are running, and call list_leads again in a minute.",
    };
  }

  return {
    status: "no_leads",
    next_step: fewLeads !== null && people === 0 ? fewLeads.step : `${NOTHING_NEW}.${few}`,
  };
}

export const listLeadsInput = z.object({
  product_id: productIdSchema,
  campaign_id: campaignIdSchema,
  status: z
    .enum(LeadStatus)
    .default("ready")
    .describe(
      "Leads in this status. ready: looked up and not contacted yet. new: still being looked up. hidden: set aside because their company or country clearly does not match who the founder looks for, because their profile has a word the founder excludes, because they work at the founder's own company, at a competitor or at a company the founder excludes, or because their Reddit account is suspended or was new and had almost no karma when they posted.",
    ),
  days: z
    .int()
    .min(1)
    .max(90)
    .optional()
    .describe(
      "Only leads whose status changed in the last so many days. For ready leads that is when they became ready, so 1 shows what is new since yesterday.",
    ),
  limit: z.int().min(1).max(25).default(10).describe("How many leads to return."),
  skip: z
    .int()
    .min(0)
    .default(0)
    .describe("How many leads to pass over, for the pages after the first."),
});

export const listLeadsTool = defineTool({
  action: "readLeads",
  name: "list_leads",
  title: "List leads",
  description: `Lists people who showed in public that they may need the founder's product, best score first. Each lead has the link to the post or page behind it, why now, who it is, and its message when one is already written. Call it first in a session about leads; one call is enough to show leads. When \`more\` is true, raise \`skip\` for the next page. \`preparing\` counts the leads still being looked up. With several campaigns it lists the leads of all of them, or of the one in \`campaign_id\`, and each lead says its \`campaign\`. When a lead's \`message\` is null, call get_lead to have it written, only for a lead the founder wants to contact. ${LEAD_FIELDS_NOTE}`,
  input: listLeadsInput,
  hints: { readOnly: true, destructive: false },
  handler: async ({ organizationId }, { days, limit, skip, status, ...named }) => {
    const { campaign_id: campaignId } = named;
    const [choice, leads, templates, counts, searching, limitStep] = await Promise.all([
      chooseCampaign(organizationId, named),
      repositories.lead.list({
        campaignId,
        changedAfter: days === undefined ? undefined : new Date(Date.now() - days * time.ONE_DAY),
        limit: limit + 1,
        skip,
        statuses: [status],
        organizationId,
      }),
      repositories.messageTemplate.listByOrganizationId(organizationId),
      repositories.lead.countMatching({
        campaignIds: campaignId === undefined ? [] : [campaignId],
        organizationId,
        scores: [],
        search: null,
        sources: [],
      }),
      areFirstSearchesRunning(organizationId, campaignId),
      leadLimitStep(organizationId),
    ]);

    if (choice === null) {
      return NO_PRODUCT;
    }

    const { product } = choice.product.rows;
    const campaigns = choice.campaigns.map(({ rows }) => rows.campaign);
    const page = leads.slice(0, limit);
    const ownTemplates = await ownTemplatesOf(choice.campaigns, templates);
    const [pageGrades, inUseOf] = await Promise.all([
      repositories.signalGrade.listShownByLeads(page),
      messagesInUseOf(page, ownTemplates),
    ]);
    const grades = Map.groupBy(pageGrades, ({ leadId }) => leadId);

    const { next_step: nextStep, ...situation } = await describeSituation({
      campaigns: meantCampaigns(choice),
      counts,
      found: page.length > 0,
      product,
      searching,
      status,
      stoppedStep: limitStep ?? pausedStepOf(choice),
      organizationId,
    });

    return {
      ...situation,
      leads: page.map((lead) => {
        const ownGrades = grades.get(lead.id) ?? [];
        const { topSignal } = lead;

        return {
          ...describeLead(lead, ownGrades, campaigns),
          signal:
            topSignal === null
              ? null
              : describeSignal(topSignal, topGradeOf(lead, ownGrades), EXCERPT_MAX_LENGTH),
          message: bestMessage(lead, inUseOf(lead), templates),
        };
      }),
      more: leads.length > limit,
      preparing: counts.new,
      next_step: nextStep,
    };
  },
});
