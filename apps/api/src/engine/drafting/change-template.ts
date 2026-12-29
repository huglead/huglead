import {
  type CampaignProduct,
  type LeadWithContext,
  type MessageChannel,
  type MessageTemplate,
  repositories,
} from "@huglead/db";
import { setTimeout } from "node:timers/promises";
import { countHit, giveBackHits } from "../preview/daily-counts.js";
import { rowVersionOf } from "../row-version.js";
import { leadChannels } from "./channels.js";
import { draftingConstants } from "./constants.js";
import { isDrafting, requestDraft } from "./draft-request.js";
import { isEditedTemplate } from "./edited-template.js";

export type TemplateChange = Partial<Pick<MessageTemplate, "instructions" | "text">>;

interface TemplateSave extends TemplateChange {
  seenVersion: string | undefined;
}

interface SavedTemplate {
  isOutdated: boolean;
  template: MessageTemplate;
}

const { previewCandidates, previewCheckMs, previewsPerDay, previewTimeoutMs, templateWriteTries } =
  draftingConstants;

export async function changeTemplate(
  campaignId: string,
  channel: MessageChannel,
  { seenVersion, ...change }: TemplateSave,
): Promise<SavedTemplate | null> {
  for (let attempt = 0; attempt < templateWriteTries; attempt += 1) {
    const templates = await repositories.messageTemplate.listByCampaignId(campaignId);
    const current = templates.find((template) => template.channel === channel);

    if (current === undefined) {
      return null;
    }

    const { version } = current;

    if (seenVersion !== undefined && seenVersion !== rowVersionOf(current)) {
      return { isOutdated: true, template: current };
    }

    const set = isEditedTemplate(current) ? current : { instructions: "", text: "" };
    const text = change.text ?? set.text;
    const instructions = change.instructions ?? set.instructions;

    if (text === set.text && instructions === set.instructions) {
      return { isOutdated: false, template: current };
    }

    if (
      await repositories.messageTemplate.updateIfVersion({
        campaignId,
        channel,
        instructions,
        text,
        version,
      })
    ) {
      const template = { ...current, instructions, text, version: version + 1 };
      return { isOutdated: false, template };
    }
  }

  throw new Error(`The ${channel} template of campaign ${campaignId} kept changing`);
}

async function waitForDraft(leadId: string): Promise<LeadWithContext | null> {
  let lead = await repositories.lead.findById(leadId);

  for (
    let waitedMs = 0;
    waitedMs < previewTimeoutMs && lead !== null && isDrafting(lead);
    waitedMs += previewCheckMs
  ) {
    await setTimeout(previewCheckMs);
    lead = await repositories.lead.findById(leadId);
  }

  return lead;
}

export async function rewritePreview(
  { campaignId, organizationId }: Pick<CampaignProduct, "campaignId" | "organizationId">,
  channel: MessageChannel,
): Promise<LeadWithContext | null> {
  const candidates = await repositories.lead.list({
    campaignId,
    limit: previewCandidates,
    statuses: ["ready"],
    organizationId,
  });
  const reachable = candidates.filter((lead) =>
    leadChannels(lead).some((leadChannel) => leadChannel.channel === channel),
  );

  if (reachable.length === 0) {
    return null;
  }

  const hit = await countHit({
    count: previewsPerDay,
    key: `engine:style-previews:${organizationId}`,
  });
  let isPaid = false;

  try {
    for (const lead of hit.isWithin ? reachable : []) {
      const start = await requestDraft(lead, { isPreview: true });
      isPaid = start === "started" || start === "drafting";

      if (start !== "refused") {
        return await waitForDraft(lead.id);
      }
    }

    return null;
  } finally {
    if (!isPaid) {
      await giveBackHits([hit]);
    }
  }
}
