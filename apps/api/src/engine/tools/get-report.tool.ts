import {
  type CampaignProduct,
  type LeadOutcomeCounts,
  repositories,
  type SentMessage,
  type SignalQuery,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import {
  campaignIdSchema,
  chooseCampaign,
  productIdSchema,
} from "../profile/organization-product.js";
import { cleanUntrustedText } from "../untrusted-text.js";
import { defineTool } from "./define-tool.js";

const MAX_SEARCHES = 20;
const MAX_MESSAGES = 5;
const MESSAGE_MAX_LENGTH = 500;
const CONTACTED_TO_COMPARE = 10;
const UNKNOWN_CHANNEL = "unknown";
const NOTHING_FOUND: LeadOutcomeCounts = {
  found: 0,
  contacted: 0,
  replied: 0,
  meetings: 0,
  won: 0,
  rejected: 0,
};
const COMPARE_CAMPAIGNS =
  "Compare the campaigns in by_campaign too: say which kind of customer brings more leads, and which one replies more once enough of them were contacted.";

interface ReportPeriod {
  foundAfter: Date;
  organizationId: string;
}

function withReplyRate<T extends Pick<LeadOutcomeCounts, "contacted" | "replied">>(counts: T) {
  const { contacted, replied } = counts;

  return {
    ...counts,
    reply_rate: contacted === 0 ? null : Math.round((100 * replied) / contacted),
  };
}

function searchName(spec: SignalQuery["spec"]): string {
  switch (spec.type) {
    case "phrase":
      return spec.phrase;
    case "competitor":
      return `people engaging with ${spec.domain} or its people`;
    case "followers":
      return `new X followers of ${spec.domain}`;
    case "own_posts":
      return "people engaging with your own LinkedIn posts";
    case "own_mentions":
      return `replies to and mentions of @${spec.xHandle} on X`;
    case "own_page_followers":
      return "followers of your company page on LinkedIn";
    case "own_followers":
      return `new X followers of @${spec.xHandle}`;
    case "people":
      return spec.event === "job_change" ? "people in a new role" : "new decision-makers";
    case "jobs":
      return `companies hiring: ${spec.search}`;
  }
}

async function compareCampaigns(campaigns: readonly CampaignProduct[], period: ReportPeriod) {
  const counted = await repositories.leadReport.countOutcomesByCampaign(period);
  const names = new Map(campaigns.map(({ campaignId, rows }) => [campaignId, rows.campaign.name]));
  const withoutLeads = campaigns
    .filter(({ campaignId }) => !counted.some((row) => row.campaignId === campaignId))
    .map(({ campaignId }) => ({ campaignId, ...NOTHING_FOUND }));

  return [...counted, ...withoutLeads].map(({ campaignId, ...counts }) => ({
    campaign_id: campaignId,
    name: names.get(campaignId),
    ...withReplyRate(counts),
  }));
}

function describeSent({ channel, leadId, text }: SentMessage) {
  return {
    lead_id: leadId,
    channel: channel ?? UNKNOWN_CHANNEL,
    text: cleanUntrustedText(text, MESSAGE_MAX_LENGTH),
  };
}

function nextStep({ contacted, found }: LeadOutcomeCounts, isComparing: boolean): string {
  if (found === 0) {
    return "Tell the founder that no leads were found in this period, and call list_leads to see what there is, or get_report again with more days.";
  }

  const compare = isComparing ? ` ${COMPARE_CAMPAIGNS}` : "";

  if (contacted < CONTACTED_TO_COMPARE) {
    return `Show the founder the numbers, say that it is too early to compare with fewer than ${String(CONTACTED_TO_COMPARE)} leads contacted, and suggest contacting the ready leads from list_leads.${compare}`;
  }

  return `Tell the founder which signals, searches, channels and messages get replies and which do not. Suggest update_tracking for searches that bring only rejected leads, and update_template when one style of message clearly works better.${compare}`;
}

export const getReportTool = defineTool({
  action: "readLeads",
  name: "get_report",
  title: "See what works",
  description:
    "Shows what became of the leads found in the last so many days: in total, by signal, by search and by channel, best first. Each lead counts for every step it reached, so a won lead is also in `meetings`, `replied` and `contacted`. `reply_rate` is the share of contacted leads that replied, in percent. `by_search` holds the searches with the most replies. `messages_with_reply` and `messages_without_reply` hold the latest messages as they were sent: compare them to see which style gets answers. With several campaigns it covers all of them and compares them in `by_campaign`, and with a `campaign_id` it covers only that one. Call it when the founder asks how it is going or what to change.",
  input: z.object({
    product_id: productIdSchema,
    campaign_id: campaignIdSchema,
    days: z
      .int()
      .min(1)
      .max(365)
      .default(30)
      .describe(
        "Leads found in the last so many days, with everything that happened to them since.",
      ),
  }),
  hints: { readOnly: true, destructive: false },
  handler: async ({ organizationId }, { days, ...named }) => {
    const choice = await chooseCampaign(organizationId, named);
    const ofAll = {
      foundAfter: new Date(Date.now() - days * time.ONE_DAY),
      organizationId,
    };
    const period = { ...ofAll, campaignId: named.campaign_id };
    const compared =
      choice?.isOpen === true ? await compareCampaigns(choice.campaigns, ofAll) : null;
    const [{ byChannel, bySearch, bySignal, totals }, withReply, withoutReply] = await Promise.all([
      repositories.leadReport.countOutcomes({ ...period, searchLimit: MAX_SEARCHES }),
      repositories.leadReport.listSentMessages({ ...period, limit: MAX_MESSAGES, replied: true }),
      repositories.leadReport.listSentMessages({ ...period, limit: MAX_MESSAGES, replied: false }),
    ]);

    return {
      days,
      totals: withReplyRate(totals),
      by_signal: bySignal.map(withReplyRate),
      by_search: bySearch.map(({ spec, ...row }) => ({
        search: searchName(spec),
        ...withReplyRate(row),
      })),
      by_channel: byChannel.map(({ channel, ...row }) => ({
        channel: channel ?? UNKNOWN_CHANNEL,
        ...withReplyRate(row),
      })),
      ...(compared === null ? {} : { by_campaign: compared }),
      messages_with_reply: withReply.map(describeSent),
      messages_without_reply: withoutReply.map(describeSent),
      next_step: nextStep(totals, compared !== null),
    };
  },
});
