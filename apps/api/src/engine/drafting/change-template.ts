import {
  type LeadWithContext,
  type MessageChannel,
  type MessageTemplate,
  repositories,
} from "@huglead/db";
import { setTimeout } from "node:timers/promises";
import { leadChannels } from "./channels.js";
import { draftingConstants } from "./constants.js";
import { isDrafting, requestDraft } from "./draft-request.js";
import { isEditedTemplate } from "./edited-template.js";

export type TemplateChange = Partial<Pick<MessageTemplate, "instructions" | "text">>;

const { previewCandidates, previewCheckMs, previewTimeoutMs, templateWriteTries } =
  draftingConstants;

export async function changeTemplate(
  productId: string,
  channel: MessageChannel,
  change: TemplateChange,
): Promise<MessageTemplate | null> {
  for (let attempt = 0; attempt < templateWriteTries; attempt += 1) {
    const templates = await repositories.messageTemplate.listByProductId(productId);
    const current = templates.find((template) => template.channel === channel);

    if (current === undefined) {
      return null;
    }

    const { version } = current;
    const set = isEditedTemplate(current) ? current : { instructions: "", text: "" };
    const text = change.text ?? set.text;
    const instructions = change.instructions ?? set.instructions;

    if (text === set.text && instructions === set.instructions) {
      return current;
    }

    if (
      await repositories.messageTemplate.updateIfVersion({
        channel,
        instructions,
        productId,
        text,
        version,
      })
    ) {
      return { ...current, instructions, text, version: version + 1 };
    }
  }

  throw new Error(`The ${channel} template of product ${productId} kept changing`);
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
  organizationId: string,
  channel: MessageChannel,
): Promise<LeadWithContext | null> {
  const candidates = await repositories.lead.list({
    limit: previewCandidates,
    statuses: ["ready"],
    organizationId,
  });
  const reachable = candidates.filter((lead) =>
    leadChannels(lead).some((leadChannel) => leadChannel.channel === channel),
  );

  for (const lead of reachable) {
    if (await requestDraft(lead, { isPreview: true })) {
      return waitForDraft(lead.id);
    }
  }

  return null;
}
