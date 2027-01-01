import {
  type Campaign,
  CampaignStatus,
  type Company,
  foundLeadStatuses,
  type LeadGrade,
  type LeadMatchInput,
  LeadMessageDirection,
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
  SequencePersonDto,
  SettableLeadStatus,
  ShownLeadStatus,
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
import { areSequencesUsed } from "../engine/sequences/are-sequences-used.js";
import { takeOver } from "../engine/sequences/take-over.js";
import { setLeadStatus } from "../engine/set-status.js";
import { shownSignalText } from "../engine/sources/engagement.js";
import { cleanUntrustedField, cleanUntrustedText } from "../engine/untrusted-text.js";
import { isWrittenBySequence, sequenceFieldOf } from "./lead-sequence.js";
import { type LeadViewer, requestedLead } from "./requested-lead.js";

const PAGE_SIZE = 25;
const EVERY_FOUND_STATUS: readonly ShownLeadStatus[] = [...foundLeadStatuses, "in_sequence"];
const SIGNAL_TEXT_MAX_LENGTH = 2000;

export interface DecidableLead extends LeadViewer {
  isPreview: boolean;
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
  statuses: readonly ShownLeadStatus[];
  userId: string;
}

type ShownLeadCounts = Record<ShownLeadStatus, number>;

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

export function toSequencePerson(
  lead: LeadWithContext,
  company: Company | undefined,
): SequencePersonDto {
  return {
    id: lead.id,
    name: leadTitleOf(lead, company),
    photoUrl: shownPersonOf(lead).avatarUrl,
    role: leadPositionOf(lead, company),
    company: leadCompanyOf(lead, company),
    companyLogoUrl: company?.logoUrl ?? null,
    hasPerson: hasPerson(lead),
  };
}

function toLeadHead(
  lead: LeadWithContext,
  grades: readonly LeadGrade[],
  campaigns: readonly Campaign[],
  company: Company | undefined,
): LeadHeadDto {
  return {
    ...toSequencePerson(lead, company),
    campaign: campaignOf(lead, campaigns),
    status: lead.status,
    score: lead.topScore,
    foundAt: lead.createdAt.toISOString(),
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

export function toLeadSignal(signal: Signal, grade?: LeadGrade): LeadSignalDto {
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
  sequence: Pick<LeadDetailsDto, "sequence">;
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
  {
    campaigns,
    contact,
    draft: { state: draft, tasks },
    sentSubject,
    sequence,
    template,
  }: LeadExtras,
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
    ...sequence,
    signals: signalsOf(lead, grades),
    templateIssue: inUse.issue,
  };
}

async function countLeads(
  match: LeadMatchInput,
  setsSequencesApart: boolean,
): Promise<ShownLeadCounts> {
  return setsSequencesApart
    ? repositories.lead.countShown(match)
    : { ...(await repositories.lead.countMatching(match)), in_sequence: 0 };
}

async function idsInSequence(leads: readonly LeadWithContext[]): Promise<ReadonlySet<string>> {
  return new Set(await repositories.lead.listInSequence(leads.map(({ id }) => id)));
}

function everyLeadOf(organizationId: string): LeadMatchInput {
  return { campaignIds: [], organizationId, scores: [], search: null, sources: [] };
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
  public async find(viewer: LeadViewer): Promise<LeadDetailsDto> {
    const { leadId, organizationId } = viewer;
    const [lead, products, sequence] = await Promise.all([
      requestedLead(organizationId, leadId),
      listCampaignsOfOrganization(organizationId),
      sequenceFieldOf(viewer),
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
      sequence,
      template: templates.get(lead.campaignId) ?? null,
    });
  }

  public async open(viewer: LeadViewer, { retry: isRetry }: OpenLeadBody): Promise<LeadDetailsDto> {
    const { leadId, organizationId } = viewer;
    const lead = await requestedLead(organizationId, leadId);
    const isWrittenTo = await isWrittenBySequence(viewer);
    await Promise.all([
      isWrittenTo ? null : requestDraft(lead, { isRetry }),
      requestCompanyBrand(lead),
    ]);
    return this.find(viewer);
  }

  public async markSent(
    viewer: LeadViewer,
    { channel, text }: MarkLeadSentBody,
  ): Promise<LeadDetailsDto> {
    const { leadId, organizationId } = viewer;
    const lead = await this.find(viewer);

    if (lead.status === leadStatuses.ready) {
      await recordOutcome(organizationId, {
        channel,
        leadId,
        outcome: "contacted",
        sentText: text,
      });
    }

    await takeOver(viewer);
    return this.find(viewer);
  }

  public async reject(
    decidable: DecidableLead,
    rejection: RejectLeadBody,
  ): Promise<LeadDetailsDto> {
    await rejectLead(decidable.organizationId, decidable.leadId, rejection);
    await takeOver(decidable);
    const lead = await this.find(decidable);

    return decidable.isPreview ? withoutContact(lead) : lead;
  }

  public async undoRejection(decidable: DecidableLead): Promise<LeadDetailsDto> {
    const { isPreview, leadId, organizationId } = decidable;
    await undoOutcome(organizationId, leadId, "rejected", { continuesWork: !isPreview });
    const lead = await this.find(decidable);

    return isPreview ? withoutContact(lead) : lead;
  }

  public async undoSent(viewer: LeadViewer): Promise<LeadDetailsDto> {
    await undoOutcome(viewer.organizationId, viewer.leadId, "contacted");
    return this.find(viewer);
  }

  public async setStatus(viewer: LeadViewer, status: SettableLeadStatus): Promise<LeadDetailsDto> {
    const { leadId, organizationId } = viewer;
    await requestedLead(organizationId, leadId);

    if (!(await setLeadStatus(organizationId, leadId, status))) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
    }

    await takeOver(viewer);
    return this.find(viewer);
  }

  public async editContact(viewer: LeadViewer, body: EditLeadContactBody): Promise<LeadDetailsDto> {
    const { leadId, organizationId } = viewer;
    const lead = await requestedLead(organizationId, leadId);
    const { data } = await this.checkedEdit(lead, body);
    await this.saveContact(lead, data);

    return this.find(viewer);
  }

  public async findContact(viewer: LeadViewer, body: EditLeadContactBody): Promise<LeadDetailsDto> {
    const { leadId, organizationId } = viewer;
    const stored = await requestedLead(organizationId, leadId);
    const { data, lead } = await this.checkedEdit(stored, body);
    const companies = await shownCompaniesOf([lead]);

    if (contactTargetOf(lead, companies.get(leadId)) === null) {
      throw new HTTPException(httpStatus.BAD_REQUEST, { message: errors.CONTACT_DETAILS_NEEDED });
    }

    await this.saveContact(stored, data);
    await requestContactSearch(lead);

    return this.find(viewer);
  }

  public async removeContact(viewer: LeadViewer): Promise<LeadDetailsDto> {
    await rejectContact(await requestedLead(viewer.organizationId, viewer.leadId));
    return this.find(viewer);
  }

  public async countWaiting(organizationId: string, userId: string): Promise<number> {
    const hasSequences = await areSequencesUsed({ organizationId, userId });
    const counts = await countLeads(everyLeadOf(organizationId), hasSequences);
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
    userId,
  }: LeadListInput): Promise<LeadListDto> {
    const areShown = areSequencesUsed({ organizationId, userId });
    const countsOf = async (input: LeadMatchInput) => countLeads(input, await areShown);
    const match: LeadMatchInput = {
      campaignIds,
      organizationId,
      scores: scores.map((level) => aiScoreBands[level]),
      search: searchable(cleanUntrustedText(search, leadSearch.MAX_LENGTH)) || null,
      sources,
    };
    const isNarrowed =
      match.search !== null || [campaignIds, scores, sources].some(({ length }) => length > 0);
    const [products, hasSequences, everyLead, narrowed, searching] = await Promise.all([
      listCampaignsOfOrganization(organizationId),
      areShown,
      countsOf(everyLeadOf(organizationId)),
      isNarrowed ? countsOf(match) : null,
      areFirstSearchesRunning(organizationId),
    ]);
    const product = firstCampaignOf(products)?.rows.product ?? null;
    const campaigns = products.map(({ rows }) => rows.campaign);
    const { in_sequence: count, ...counts } = everyLead;
    const { in_sequence: matchingInSequence, ...matching } = narrowed ?? everyLead;
    const shownStatuses = statuses.length === 0 ? EVERY_FOUND_STATUS : statuses;
    const total = shownStatuses.reduce((sum, status) => sum + (narrowed ?? everyLead)[status], 0);
    const shownPage = Math.min(page, Math.max(1, Math.ceil(total / PAGE_SIZE)));
    const leads = await repositories.lead.listPage({
      ...match,
      direction,
      limit: PAGE_SIZE,
      setsSequencesApart: hasSequences,
      skip: (shownPage - 1) * PAGE_SIZE,
      sort,
      statuses: shownStatuses,
    });
    const [grades, companies, templates, setupIssue, inSequence] = await Promise.all([
      repositories.signalGrade.listShownByLeads(leads),
      shownCompaniesOf(leads),
      ownTemplatesOf(products),
      product === null ? null : setupIssueOf(product),
      hasSequences ? idsInSequence(leads) : null,
    ]);
    const gradesOf = Map.groupBy(grades, ({ leadId }) => leadId);
    const toSummary = (lead: LeadWithContext): LeadSummaryDto => {
      const summary = toLeadSummary(
        lead,
        gradesOf.get(lead.id) ?? [],
        campaigns,
        companies.get(lead.id),
        templates.get(lead.campaignId),
      );

      if (inSequence === null) {
        return summary;
      }

      const isInSequence = inSequence.has(lead.id);
      return { ...summary, isInSequence, lacksMessage: summary.lacksMessage && !isInSequence };
    };

    return {
      activity: activityOf(product, campaigns, searching),
      campaigns: campaigns.map(toLeadCampaign),
      setupIssue,
      counts,
      matching,
      ...(hasSequences && { inSequence: { count, matching: matchingInSequence } }),
      leads: leads.map(toSummary),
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
