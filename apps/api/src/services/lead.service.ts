import {
  type Campaign,
  CampaignStatus,
  type Company,
  foundLeadStatuses,
  type LeadGrade,
  type LeadMatchInput,
  LeadMessageDirection,
  type LeadStatus,
  LeadStatus as leadStatuses,
  type LeadUpdate,
  type LeadWithContext,
  MessageChannel as messageChannels,
  type Product,
  repositories,
  type Signal,
  type SignalSource,
} from "@huglead/db";
import { aiScoreBands, errors, httpStatus, leadSearch } from "@huglead/shared/constants";
import type {
  AiScoreLevel,
  LeadActivity,
  LeadCampaignDto,
  LeadDetailsDto,
  LeadHeadDto,
  LeadListDto,
  LeadMessageDto,
  LeadSignalDto,
  LeadSort,
  LeadSummaryDto,
  MarkLeadSentBody,
  OpenLeadBody,
  RejectLeadBody,
  SettableLeadStatus,
  SortDirection,
} from "@huglead/shared/dtos";
import type { EditLeadContactBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import {
  campaignWithId,
  firstCampaignOf,
  listCampaignsOfOrganization,
} from "../engine/campaign-product.js";
import { type DueDraft, dueDraftOf, requestDraft } from "../engine/drafting/draft-request.js";
import { type OwnTemplate, ownTemplatesOf } from "../engine/drafting/own-template.js";
import { companyLookupOf, requestCompanyBrand } from "../engine/enrichment/company-brand.js";
import {
  type ContactChange,
  foundLinksOf,
  rejectContact,
} from "../engine/enrichment/contact-change.js";
import { contactTargetOf } from "../engine/enrichment/contact-clues.js";
import { canTypeCompany, contactEditOf } from "../engine/enrichment/contact-edits.js";
import { requestContactSearch } from "../engine/enrichment/contact-request.js";
import { contactSearchOf } from "../engine/enrichment/contact-state.js";
import { leadContactOf, NO_CONTACT } from "../engine/lead-contact.js";
import {
  hasPerson,
  leadCompanyOf,
  leadPositionOf,
  leadTitleOf,
  shownCompaniesOf,
  shownPersonOf,
  topGradeOf,
  whyNowOf,
} from "../engine/lead-facts.js";
import { searchable } from "../engine/lead-keys.js";
import {
  companyDetailsOf,
  NO_PROFILES,
  profilesOf,
  shownAddressOf,
  webHref,
} from "../engine/lead-links.js";
import { type MessagesInUse, messagesInUse } from "../engine/lead-messages.js";
import { recordOutcome, rejectLead, undoOutcome } from "../engine/outcomes.js";
import { removedProfilesOf } from "../engine/person.js";
import { setupIssueOf } from "../engine/preview/setup-failure.js";
import { areFirstSearchesRunning } from "../engine/profile/searches.js";
import { refreshLeadKeys } from "../engine/refresh-lead-keys.js";
import { setLeadStatus } from "../engine/set-status.js";
import { shownSignalText } from "../engine/sources/engagement.js";
import { cleanUntrustedField, cleanUntrustedText } from "../engine/untrusted-text.js";
import { requestedLead } from "./requested-lead.js";

const PAGE_SIZE = 25;
const SIGNAL_TEXT_MAX_LENGTH = 2000;

export interface DecidableLead {
  isPreview: boolean;
  leadId: string;
  organizationId: string;
}

interface LeadListInput {
  campaignIds: readonly string[];
  direction: SortDirection;
  organizationId: string;
  page: number;
  scores: readonly AiScoreLevel[];
  search: string;
  sort: LeadSort;
  sources: readonly SignalSource[];
  statuses: readonly LeadStatus[];
}

function activityOf(
  product: Product | null,
  campaigns: readonly Campaign[],
  searching: boolean,
): LeadActivity {
  if (product === null) {
    return "not_described";
  }

  if (product.status === "needs_description") {
    return "needs_description";
  }

  if (product.status === "building") {
    return "reading_website";
  }

  if (
    product.status === "paused" ||
    !campaigns.some(({ status }) => status === CampaignStatus.active)
  ) {
    return "paused";
  }

  return searching ? "searching" : "watching";
}

function toLeadCampaign({ id, name }: Campaign): LeadCampaignDto {
  return { id, name };
}

function campaignOf(
  { campaignId }: LeadWithContext,
  campaigns: readonly Campaign[],
): LeadCampaignDto {
  const campaign = campaigns.find(({ id }) => id === campaignId);
  return campaign === undefined ? { id: campaignId, name: "" } : toLeadCampaign(campaign);
}

function toLeadHead(
  lead: LeadWithContext,
  grades: readonly LeadGrade[],
  campaigns: readonly Campaign[],
  company: Company | undefined,
): LeadHeadDto {
  return {
    id: lead.id,
    campaign: campaignOf(lead, campaigns),
    status: lead.status,
    score: lead.topScore,
    foundAt: lead.createdAt.toISOString(),
    name: leadTitleOf(lead, company),
    photoUrl: shownPersonOf(lead).avatarUrl,
    role: leadPositionOf(lead, company),
    company: leadCompanyOf(lead, company),
    companyLogoUrl: company?.logoUrl ?? null,
    hasPerson: hasPerson(lead),
    whyNow: whyNowOf(lead, grades),
    rejectionCode: lead.rejectionCode,
    rejectionReason: cleanUntrustedField(lead.rejectionReason),
  };
}

export function toLeadSummary(
  lead: LeadWithContext,
  grades: readonly LeadGrade[],
  campaigns: readonly Campaign[],
  company: Company | undefined,
  template: OwnTemplate | null = null,
): LeadSummaryDto {
  const { topSignal } = lead;

  return {
    ...toLeadHead(lead, grades, campaigns, company),
    lacksMessage:
      lead.status === leadStatuses.ready &&
      template !== null &&
      messagesInUse(lead, company, template).messages.length === 0,
    signal:
      topSignal === null
        ? null
        : {
            kind: topGradeOf(lead, grades)?.kind ?? topSignal.kind,
            source: topSignal.source,
          },
    signalCount: grades.length,
  };
}

function toLeadSignal(signal: Signal, grade?: LeadGrade): LeadSignalDto {
  const { id, kind, postedAt, source, url } = signal;

  return {
    id,
    kind: grade?.kind ?? kind,
    source,
    postedAt: postedAt.toISOString(),
    text: shownSignalText(signal, SIGNAL_TEXT_MAX_LENGTH) || null,
    url: webHref(url),
    whyNow: grade?.whyNow ?? null,
  };
}

function signalsOf({ topSignal }: LeadWithContext, grades: readonly LeadGrade[]): LeadSignalDto[] {
  const signals = grades.map((grade) => toLeadSignal(grade.signal, grade));

  return signals.length === 0 && topSignal !== null
    ? [toLeadSignal(topSignal)]
    : signals.toSorted((left, right) => right.postedAt.localeCompare(left.postedAt));
}

async function sentSubjectOf({
  id: leadId,
  organizationId,
  sentChannel,
  sentText,
}: LeadWithContext): Promise<string | null> {
  if (sentText === null) {
    return null;
  }

  const conversation = await repositories.leadMessage.listByLead({ leadId, organizationId });
  const sent = conversation.find(
    ({ channel, direction, text }) =>
      direction === LeadMessageDirection.outgoing && channel === sentChannel && text === sentText,
  );

  return sent?.subject ?? null;
}

export function toLeadMessages(
  { sentChannel, sentText }: Pick<LeadWithContext, "sentChannel" | "sentText">,
  inUse: MessagesInUse,
  sentSubject: string | null = null,
): LeadMessageDto[] {
  const messages = inUse.messages.flatMap((message) => {
    const { channel, subject, text } = message;
    const sent = sentText !== null && channel === sentChannel;
    const sendTo = shownAddressOf(message);
    const shownText = sent ? sentText : text;
    const shownSubject = (sent ? sentSubject : null) ?? (shownText === text ? subject : null);

    return sent || sendTo !== null || channel === messageChannels.direct
      ? [{ channel, sendTo, sent, subject: shownSubject, text: shownText }]
      : [];
  });

  return sentChannel === null || sentText === null || messages.some(({ sent }) => sent)
    ? messages
    : [
        { channel: sentChannel, sendTo: null, sent: true, subject: sentSubject, text: sentText },
        ...messages,
      ];
}

interface LeadExtras {
  campaigns: readonly Campaign[];
  contact: Pick<LeadDetailsDto, "contact" | "contactSearch">;
  draft: DueDraft;
  sentSubject: string | null;
  template: OwnTemplate | null;
}

async function contactOf(
  lead: LeadWithContext,
  company: Company | undefined,
): Promise<LeadExtras["contact"]> {
  const contactSearch = await contactSearchOf(lead, company);
  return { contact: await leadContactOf(lead, company, contactSearch), contactSearch };
}

function toLeadDetails(
  lead: LeadWithContext,
  grades: readonly LeadGrade[],
  company: Company | undefined,
  { campaigns, contact, draft: { state: draft, tasks }, sentSubject, template }: LeadExtras,
): LeadDetailsDto {
  const inUse = messagesInUse(lead, company, template);
  const messages = toLeadMessages(lead, inUse, sentSubject);
  const isBeingReplaced = draft === null || draft === "drafting";

  return {
    ...toLeadHead(lead, grades, campaigns, company),
    companyDetails: companyDetailsOf(lead, company),
    companyLookup: companyLookupOf(company),
    ...contact,
    draft,
    location: cleanUntrustedField(shownPersonOf(lead).location),
    messages: isBeingReplaced
      ? messages.filter(({ channel }) => !tasks.some((task) => task.channel === channel))
      : messages,
    profiles: profilesOf(lead),
    signals: signalsOf(lead, grades),
    templateIssue: inUse.issue,
  };
}

function withoutContact(lead: LeadDetailsDto): LeadDetailsDto {
  return {
    ...lead,
    companyDetails: null,
    companyLookup: null,
    contact: NO_CONTACT,
    contactSearch: null,
    draft: null,
    messages: [],
    profiles: NO_PROFILES,
    signals: [],
    templateIssue: null,
  };
}

export class LeadService {
  public async find(organizationId: string, leadId: string): Promise<LeadDetailsDto> {
    const [lead, products] = await Promise.all([
      requestedLead(organizationId, leadId),
      listCampaignsOfOrganization(organizationId),
    ]);
    const [grades, companies, templates, draft, sentSubject] = await Promise.all([
      repositories.signalGrade.listShownByLeads([lead]),
      shownCompaniesOf([lead]),
      ownTemplatesOf(products),
      dueDraftOf(lead, campaignWithId(products, lead.campaignId)),
      sentSubjectOf(lead),
    ]);

    const company = companies.get(lead.id);
    const contact = await contactOf(lead, company);

    return toLeadDetails(lead, grades, company, {
      campaigns: products.map(({ rows }) => rows.campaign),
      contact,
      draft,
      sentSubject,
      template: templates.get(lead.campaignId) ?? null,
    });
  }

  public async open(
    organizationId: string,
    leadId: string,
    { retry: isRetry }: OpenLeadBody,
  ): Promise<LeadDetailsDto> {
    const lead = await requestedLead(organizationId, leadId);
    await Promise.all([requestDraft(lead, { isRetry }), requestCompanyBrand(lead)]);
    return this.find(organizationId, leadId);
  }

  public async markSent(
    organizationId: string,
    leadId: string,
    { channel, text }: MarkLeadSentBody,
  ): Promise<LeadDetailsDto> {
    const lead = await this.find(organizationId, leadId);

    if (lead.status !== leadStatuses.ready) {
      return lead;
    }

    await recordOutcome(organizationId, {
      channel,
      leadId,
      outcome: "contacted",
      sentText: text,
    });
    return this.find(organizationId, leadId);
  }

  public async reject(
    { isPreview, leadId, organizationId }: DecidableLead,
    rejection: RejectLeadBody,
  ): Promise<LeadDetailsDto> {
    await rejectLead(organizationId, leadId, rejection);
    const lead = await this.find(organizationId, leadId);

    return isPreview ? withoutContact(lead) : lead;
  }

  public async undoRejection({
    isPreview,
    leadId,
    organizationId,
  }: DecidableLead): Promise<LeadDetailsDto> {
    await undoOutcome(organizationId, leadId, "rejected", { continuesWork: !isPreview });
    const lead = await this.find(organizationId, leadId);

    return isPreview ? withoutContact(lead) : lead;
  }

  public async undoSent(organizationId: string, leadId: string): Promise<LeadDetailsDto> {
    await undoOutcome(organizationId, leadId, "contacted");
    return this.find(organizationId, leadId);
  }

  public async setStatus(
    organizationId: string,
    leadId: string,
    status: SettableLeadStatus,
  ): Promise<LeadDetailsDto> {
    await requestedLead(organizationId, leadId);

    if (!(await setLeadStatus(organizationId, leadId, status))) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
    }

    return this.find(organizationId, leadId);
  }

  public async editContact(
    organizationId: string,
    leadId: string,
    body: EditLeadContactBody,
  ): Promise<LeadDetailsDto> {
    const lead = await requestedLead(organizationId, leadId);
    const { data } = await this.checkedEdit(lead, body);
    await this.saveContact(lead, data);

    return this.find(organizationId, leadId);
  }

  public async findContact(
    organizationId: string,
    leadId: string,
    body: EditLeadContactBody,
  ): Promise<LeadDetailsDto> {
    const stored = await requestedLead(organizationId, leadId);
    const { data, lead } = await this.checkedEdit(stored, body);
    const companies = await shownCompaniesOf([lead]);

    if (contactTargetOf(lead, companies.get(leadId)) === null) {
      throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.CONTACT_DETAILS_NEEDED });
    }

    await this.saveContact(stored, data);
    await requestContactSearch(lead);

    return this.find(organizationId, leadId);
  }

  public async removeContact(organizationId: string, leadId: string): Promise<LeadDetailsDto> {
    await rejectContact(await requestedLead(organizationId, leadId));
    return this.find(organizationId, leadId);
  }

  public async countWaiting(organizationId: string): Promise<number> {
    const counts = await repositories.lead.countByStatus(organizationId);
    return counts.new + counts.ready;
  }

  public async list({
    campaignIds,
    direction,
    organizationId,
    page,
    scores,
    search,
    sort,
    sources,
    statuses,
  }: LeadListInput): Promise<LeadListDto> {
    const match: LeadMatchInput = {
      campaignIds,
      organizationId,
      scores: scores.map((level) => aiScoreBands[level]),
      search: searchable(cleanUntrustedText(search, leadSearch.MAX_LENGTH)) || null,
      sources,
    };
    const isNarrowed =
      match.search !== null || [campaignIds, scores, sources].some(({ length }) => length > 0);
    const [products, counts, narrowed, searching] = await Promise.all([
      listCampaignsOfOrganization(organizationId),
      repositories.lead.countByStatus(organizationId),
      isNarrowed ? repositories.lead.countMatching(match) : null,
      areFirstSearchesRunning(organizationId),
    ]);
    const product = firstCampaignOf(products)?.rows.product ?? null;
    const campaigns = products.map(({ rows }) => rows.campaign);
    const matching = narrowed ?? counts;
    const shownStatuses = statuses.length === 0 ? foundLeadStatuses : statuses;
    const total = shownStatuses.reduce((sum, status) => sum + matching[status], 0);
    const shownPage = Math.min(page, Math.max(1, Math.ceil(total / PAGE_SIZE)));
    const leads = await repositories.lead.listPage({
      ...match,
      direction,
      limit: PAGE_SIZE,
      skip: (shownPage - 1) * PAGE_SIZE,
      sort,
      statuses: shownStatuses,
    });
    const [grades, companies, templates, setupIssue] = await Promise.all([
      repositories.signalGrade.listShownByLeads(leads),
      shownCompaniesOf(leads),
      ownTemplatesOf(products),
      product === null ? null : setupIssueOf(product),
    ]);
    const gradesOf = Map.groupBy(grades, ({ leadId }) => leadId);

    return {
      activity: activityOf(product, campaigns, searching),
      campaigns: campaigns.map(toLeadCampaign),
      setupIssue,
      counts,
      matching,
      leads: leads.map((lead) =>
        toLeadSummary(
          lead,
          gradesOf.get(lead.id) ?? [],
          campaigns,
          companies.get(lead.id),
          templates.get(lead.campaignId),
        ),
      ),
      page: shownPage,
      pageSize: PAGE_SIZE,
      total,
    };
  }

  private async checkedEdit(
    lead: LeadWithContext,
    body: EditLeadContactBody,
  ): Promise<ContactChange> {
    const change = contactEditOf(lead, body);
    const typedUrls = [change.lead.editedLinkedinUrl, change.lead.editedXUrl].filter(
      (url) => url !== null,
    );

    if ((await removedProfilesOf(typedUrls)).size > 0) {
      throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.PROFILE_UNAVAILABLE });
    }

    if (body.company != null) {
      const companies = await shownCompaniesOf([lead]);

      if (!canTypeCompany(lead, companies.get(lead.id))) {
        throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
      }
    }

    return change;
  }

  private async saveContact(lead: LeadWithContext, data: LeadUpdate): Promise<void> {
    if (Object.keys(data).length === 0) {
      return;
    }

    if (!(await repositories.lead.updateIfContactUnchanged(foundLinksOf(lead), data))) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
    }

    await refreshLeadKeys(lead.id);
  }
}
