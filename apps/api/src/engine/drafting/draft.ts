import {
  repositories,
  type CampaignProduct,
  type LeadWithContext,
  type MessageTemplate,
  type Product,
  type SignalGradeWithSignal,
} from "@huglead/db";
import { findCampaignProduct } from "../campaign-product.js";
import { topGradeOf } from "../lead-facts.js";
import { leadChannels, type LeadChannel } from "./channels.js";
import { draftingConstants } from "./constants.js";
import { isEditedTemplate } from "./edited-template.js";
import { usesOwnTemplate } from "./own-template.js";
import type { WrittenMessages } from "./write-messages.js";

export interface MessageTask extends LeadChannel {
  template: Pick<MessageTemplate, "instructions" | "text" | "version">;
}

export interface LeadDraft {
  grade: SignalGradeWithSignal | undefined;
  lead: LeadWithContext;
  product: CampaignProduct;
  tasks: MessageTask[];
  templates: MessageTemplate[];
}

const { untemplatedMaxLength } = draftingConstants;

function messageTask(channel: LeadChannel, template: MessageTask["template"]): MessageTask {
  const maxLength = isEditedTemplate(template)
    ? channel.maxLength
    : Math.min(channel.maxLength, untemplatedMaxLength[channel.channel]);

  return { ...channel, maxLength, template };
}

export function isOutdated(
  channel: string,
  templateVersion: number,
  templates: ReadonlyArray<Pick<MessageTemplate, "channel" | "version">>,
): boolean {
  return templates.some(
    (template) => template.channel === channel && template.version > templateVersion,
  );
}

export function messageTasks(
  lead: LeadWithContext,
  product: Product,
  templates: readonly MessageTemplate[],
): MessageTask[] {
  if (lead.status !== "ready" || usesOwnTemplate(product, templates)) {
    return [];
  }

  return leadChannels(lead).flatMap((channel) => {
    const template = templates.find((candidate) => candidate.channel === channel.channel);
    const writtenVersion = lead.messages[channel.channel]?.templateVersion ?? 0;

    return template === undefined || template.version <= writtenVersion
      ? []
      : [messageTask(channel, template)];
  });
}

export async function prepareDraft(lead: LeadWithContext): Promise<LeadDraft | null> {
  const [product, templates, grades] = await Promise.all([
    findCampaignProduct(lead.productId, lead.campaignId),
    repositories.messageTemplate.listByProductId(lead.productId),
    repositories.signalGrade.listByLeadIds([lead.id]),
  ]);
  const tasks = product === null ? [] : messageTasks(lead, product, templates);

  if (product === null || tasks.length === 0) {
    return null;
  }

  return { grade: topGradeOf(lead, grades), lead, product, tasks, templates };
}

export async function saveDraft({ lead }: LeadDraft, written: WrittenMessages): Promise<void> {
  await repositories.lead.saveMessages(lead, written);
}

export async function hasNewerTemplate({ product, templates }: LeadDraft): Promise<boolean> {
  const versions = new Map(templates.map(({ channel, version }) => [channel, version]));
  const current = await repositories.messageTemplate.listByProductId(product.id);

  return current.some(({ channel, version }) => versions.get(channel) !== version);
}
