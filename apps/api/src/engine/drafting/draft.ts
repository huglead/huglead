import {
  MessageChannel,
  repositories,
  type CampaignProduct,
  type LeadGrade,
  type LeadWithContext,
  type MessageTemplate,
  type SignalGradeWithSignal,
} from "@huglead/db";
import { findCampaignProduct } from "../campaign-product.js";
import { emailAtOf } from "../enrichment/email-company.js";
import { isPost } from "../grading/lead-score.js";
import { shownCompaniesOf, topGradeOf } from "../lead-facts.js";
import { hasOwnWords } from "../sources/engagement.js";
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
  isEmailElsewhere: boolean;
  lead: LeadWithContext;
  otherActions: SignalGradeWithSignal[];
  product: CampaignProduct;
  tasks: MessageTask[];
  templates: MessageTemplate[];
}

const { otherActionsMax, untemplatedMaxLength } = draftingConstants;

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
  product: CampaignProduct,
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

async function hasEmailElsewhere(lead: LeadWithContext): Promise<boolean> {
  const companies = await shownCompaniesOf([lead]);
  const emailAt = await emailAtOf(lead, companies.get(lead.id));

  return emailAt?.kind === "other_company";
}

export function otherActionsOf(
  { campaignId, topSignalId }: LeadWithContext,
  grades: readonly LeadGrade[],
): LeadGrade[] {
  return grades
    .filter(
      (grade) =>
        grade.campaignId === campaignId &&
        grade.signalId !== topSignalId &&
        (isPost(grade.signal) || hasOwnWords(grade.signal)),
    )
    .slice(0, otherActionsMax);
}

export async function prepareDraft(lead: LeadWithContext): Promise<LeadDraft | null> {
  const [product, templates, grades] = await Promise.all([
    findCampaignProduct(lead.productId, lead.campaignId),
    repositories.messageTemplate.listByCampaignId(lead.campaignId),
    repositories.signalGrade.listByLeadIds([lead.id]),
  ]);
  const tasks = product === null ? [] : messageTasks(lead, product, templates);

  if (product === null || tasks.length === 0) {
    return null;
  }

  const grade = topGradeOf(lead, grades);
  const otherActions = otherActionsOf(lead, grades);
  const isEmailElsewhere = await hasEmailElsewhere(lead);

  return { grade, isEmailElsewhere, lead, otherActions, product, tasks, templates };
}

export async function saveDraft(
  { isEmailElsewhere, lead }: LeadDraft,
  written: WrittenMessages,
): Promise<void> {
  const { email } = MessageChannel;
  const isBetterKnown = written.best !== null && written.best.channel !== email;

  if (isEmailElsewhere && lead.channel === email && isBetterKnown) {
    await repositories.lead.updateIfDraftUnchanged(lead, { channel: null, channelReason: null });
  }

  await repositories.lead.saveMessages(lead, written);
}

export async function hasNewerTemplate({ product, templates }: LeadDraft): Promise<boolean> {
  const versions = new Map(templates.map(({ channel, version }) => [channel, version]));
  const current = await repositories.messageTemplate.listByCampaignId(product.campaignId);

  return current.some(({ channel, version }) => versions.get(channel) !== version);
}
