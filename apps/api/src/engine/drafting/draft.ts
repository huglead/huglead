import {
  repositories,
  type LeadWithContext,
  type MessageTemplate,
  type Product,
  type SignalGradeWithSignal,
} from "@huglead/db";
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
  product: Product;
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
    repositories.product.findById(lead.productId),
    repositories.messageTemplate.listByProductId(lead.productId),
    repositories.signalGrade.listByLeadIds([lead.id]),
  ]);
  const tasks = product === null ? [] : messageTasks(lead, product, templates);

  if (product === null || tasks.length === 0) {
    return null;
  }

  const grade = grades.find(({ signalId }) => signalId === lead.topSignalId);
  return { grade, lead, product, tasks, templates };
}

export async function saveDraft(
  { lead }: LeadDraft,
  { best, messages }: WrittenMessages,
): Promise<void> {
  if (lead.channel === null && best !== null) {
    await repositories.lead.updateIfStatus(lead.id, ["ready", "rejected"], best);
  }

  await repositories.lead.saveMessages(lead.id, messages);
}

export async function hasNewerTemplate({ product, templates }: LeadDraft): Promise<boolean> {
  const versions = new Map(templates.map(({ channel, version }) => [channel, version]));
  const current = await repositories.messageTemplate.listByProductId(product.id);

  return current.some(({ channel, version }) => versions.get(channel) !== version);
}
