import {
  type LeadWithContext,
  type MessageChannel,
  type MessageTemplate,
  repositories,
} from "@huglead/db";
import { setTimeout } from "node:timers/promises";
import { countHit, giveBackHits } from "../preview/daily-counts.js";
import { leadChannels } from "./channels.js";
import { draftingConstants } from "./constants.js";
import { isDrafting, requestDraft } from "./draft-request.js";
import { isEditedTemplate } from "./edited-template.js";

export type TemplateChange = Partial<Pick<MessageTemplate, "instructions" | "text">>;

const { previewCandidates, previewCheckMs, previewsPerDay, previewTimeoutMs, templateWriteTries } =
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
      // A lead being written is written once more when its template changed meanwhile.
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
