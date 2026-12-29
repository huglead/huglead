import {
  type CampaignProduct,
  type Company,
  isOnboarding,
  MessageMode,
  repositories,
  type UnsentLead,
} from "@huglead/db";
import { errors, httpStatus, type TemplateVariable } from "@huglead/shared/constants";
import type { MessagePreviewDto, MessageStyleDto, PreviewChoiceDto } from "@huglead/shared/dtos";
import { templateVariablesIn } from "@huglead/shared/utils";
import type { PreviewMessageTemplateBody, SaveMessageStyleBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { draftingConstants } from "../engine/drafting/constants.js";
import {
  type OwnTemplate,
  savedTemplateSubject,
  savedTemplateText,
  senderNameOf,
  usesOwnTemplate,
} from "../engine/drafting/own-template.js";
import { templateMessagesOf } from "../engine/drafting/template-messages.js";
import {
  plainValue,
  type TemplateValues,
  templateValuesOf,
} from "../engine/drafting/template-values.js";
import { leadTitleOf, shownCompaniesOf } from "../engine/lead-facts.js";
import { messagesInUse } from "../engine/lead-messages.js";
import { createTemplates } from "../engine/profile/message-templates.js";
import { toLeadMessages } from "./lead.service.js";
import { findRequestedCampaign } from "./requested-campaign.js";
import { requestedLead } from "./requested-lead.js";

type TemplateParts = Omit<Extract<SaveMessageStyleBody, { mode: "template" }>, "mode">;

type MessagePreview = NonNullable<MessagePreviewDto["lead"]>;

interface WrittenLead {
  choice: PreviewChoiceDto;
  issue: MessagePreview["templateIssue"];
}

const { checkedLeads } = draftingConstants;
const CHOICES_SHOWN = 50;

async function campaignOf(
  organizationId: string,
  campaignId: string | undefined,
): Promise<CampaignProduct> {
  const product = await findRequestedCampaign(organizationId, campaignId);

  if (product === null) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return product;
}

function knownCounts(leads: readonly TemplateValues[]): MessageStyleDto["knownFor"] {
  const count = (variable: TemplateVariable): number =>
    leads.filter((values) => values[variable] !== null).length;

  return {
    first_name: count("first_name"),
    last_name: count("last_name"),
    company: count("company"),
    job_title: count("job_title"),
    sender_name: count("sender_name"),
  };
}

function toChoice(
  lead: UnsentLead,
  company: Company | undefined,
  isReached: boolean,
): PreviewChoiceDto {
  return {
    id: lead.id,
    isReached,
    name: leadTitleOf(lead, company),
    source: lead.topSignal?.source ?? null,
  };
}

function shownChoices(
  choices: readonly PreviewChoiceDto[],
  leadId: string | null,
): PreviewChoiceDto[] {
  const reachedFirst = choices.toSorted(
    (left, right) => Number(right.isReached) - Number(left.isReached),
  );
  const shown = reachedFirst.slice(0, CHOICES_SHOWN);
  const chosen = reachedFirst.slice(CHOICES_SHOWN).filter(({ id }) => id === leadId);

  return [...chosen, ...shown];
}

async function previewLead(
  { campaignId, organizationId }: CampaignProduct,
  leadId: string,
  template: OwnTemplate,
): Promise<MessagePreview> {
  const lead = await requestedLead(organizationId, leadId);

  if (lead.campaignId !== campaignId) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  const companies = await shownCompaniesOf([lead]);
  const inUse = messagesInUse(lead, companies.get(lead.id), template);

  return {
    id: lead.id,
    isDisclosureAdded: inUse.isDisclosureAdded,
    messages: toLeadMessages(lead, inUse),
    templateIssue: inUse.issue,
  };
}

export class MessageStyleService {
  public async find(organizationId: string, requestedId?: string): Promise<MessageStyleDto> {
    const product = await campaignOf(organizationId, requestedId);
    const { campaignId } = product;
    const [leads, templates, senderName, counts] = await Promise.all([
      repositories.lead.listUnsent({ campaignId, limit: checkedLeads }),
      repositories.messageTemplate.listByCampaignId(campaignId),
      senderNameOf(organizationId),
      repositories.lead.countMatching({
        campaignIds: [campaignId],
        organizationId,
        scores: [],
        search: null,
        sources: [],
      }),
    ]);
    const companies = await shownCompaniesOf(leads);
    const values = leads.map((lead) => templateValuesOf(lead, companies.get(lead.id), senderName));

    return {
      mode: usesOwnTemplate(product, templates) ? MessageMode.template : MessageMode.ai,
      subject: savedTemplateSubject(templates),
      text: savedTemplateText(templates),
      senderName: plainValue(senderName),
      checkedLeads: leads.length,
      knownFor: knownCounts(values),
      unsentLeads: counts.ready,
    };
  }

  public async preview(
    organizationId: string,
    { leadId, subject, text }: PreviewMessageTemplateBody,
    requestedId?: string,
  ): Promise<MessagePreviewDto> {
    const product = await campaignOf(organizationId, requestedId);
    const [leads, senderName] = await Promise.all([
      repositories.lead.listUnsent({ campaignId: product.campaignId, limit: checkedLeads }),
      senderNameOf(organizationId),
    ]);
    const companies = await shownCompaniesOf(leads);
    const template: OwnTemplate = { product, senderName, subject, text };
    const written = leads.map((lead): WrittenLead => {
      const company = companies.get(lead.id);
      const { issue, messages } = templateMessagesOf(lead, company, template);
      return { choice: toChoice(lead, company, messages.length > 0), issue };
    });
    const choices = shownChoices(
      written.map(({ choice }) => choice),
      leadId,
    );
    const shownId = leadId ?? choices[0]?.id;
    const unreached = written.filter(({ choice }) => !choice.isReached);
    const missing = templateVariablesIn(text)
      .map((variable) => ({
        leads: unreached.filter(({ issue }) => issue?.missing.includes(variable)).length,
        variable,
      }))
      .filter(({ leads: count }) => count > 0);

    return {
      checkedLeads: leads.length,
      reachedLeads: written.length - unreached.length,
      tooLongLeads: unreached.filter(({ issue }) => issue?.missing.length === 0).length,
      missing,
      choices,
      lead: shownId === undefined ? null : await previewLead(product, shownId, template),
    };
  }

  public async save(
    organizationId: string,
    style: SaveMessageStyleBody,
    requestedId?: string,
  ): Promise<MessageStyleDto> {
    const product = await campaignOf(organizationId, requestedId);
    const { campaignId } = product;

    if (product.status === "building" && isOnboarding(product)) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.PRODUCT_BUILDING });
    }

    if (style.mode === MessageMode.template) {
      await this.saveTemplate(product, style);
    }

    await repositories.campaign.saveMessageMode(campaignId, style.mode);
    return this.find(organizationId, campaignId);
  }

  private async saveTemplate(
    product: CampaignProduct,
    { subject, text }: TemplateParts,
  ): Promise<void> {
    const { campaignId } = product;

    if (text === undefined) {
      const templates = await repositories.messageTemplate.listByCampaignId(campaignId);

      if (savedTemplateText(templates) === null) {
        throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.INVALID_DATA });
      }

      if (subject === undefined) {
        return;
      }
    }

    const update = { fixedSubject: subject, fixedText: text };

    if (!(await repositories.messageTemplate.saveFixedText(campaignId, update))) {
      await createTemplates(product);
      await repositories.messageTemplate.saveFixedText(campaignId, update);
    }
  }
}
