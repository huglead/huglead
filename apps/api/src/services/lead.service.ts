import {
  type Company,
  foundLeadStatuses,
  type LeadMatchInput,
  type LeadStatus,
  LeadStatus as leadStatuses,
  type LeadWithContext,
  MessageChannel as messageChannels,
  type Product,
  repositories,
  type Signal,
  type SignalGradeWithSignal,
  type SignalSource,
} from "@huglead/db";
import { aiScoreBands, errors, httpStatus, leadSearch } from "@huglead/shared/constants";
import type {
  AiScoreLevel,
  LeadActivity,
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
import { HTTPException } from "hono/http-exception";
import { type DueDraft, dueDraftOf, requestDraft } from "../engine/drafting/draft-request.js";
import { type OwnTemplate, ownTemplateOf } from "../engine/drafting/own-template.js";
import { companiesOf, knownCompanyOf } from "../engine/enrichment/company.js";
import {
  hasPerson,
  leadCompanyOf,
  leadPositionOf,
  leadTitleOf,
  profileUrlOf,
  topGradeOf,
  whyNowOf,
} from "../engine/lead-facts.js";
import { searchable } from "../engine/lead-keys.js";
import { type MessagesInUse, messagesInUse } from "../engine/lead-messages.js";
import { recordOutcome, rejectLead, undoOutcome } from "../engine/outcomes.js";
import { setupIssueOf } from "../engine/preview/setup-failure.js";
import { areFirstSearchesRunning } from "../engine/profile/searches.js";
import { setLeadStatus } from "../engine/set-status.js";
import { shownSignalText } from "../engine/sources/engagement.js";
import { cleanUntrustedField, cleanUntrustedText } from "../engine/untrusted-text.js";
import { parseWebUrl } from "../engine/web-url.js";

const PAGE_SIZE = 25;
const SIGNAL_TEXT_MAX_LENGTH = 2000;

export interface DecidableLead {
  isPreview: boolean;
  leadId: string;
  organizationId: string;
}

interface LeadListInput {
  direction: SortDirection;
  organizationId: string;
  page: number;
  scores: readonly AiScoreLevel[];
  search: string;
  sort: LeadSort;
  sources: readonly SignalSource[];
  statuses: readonly LeadStatus[];
}

function activityOf(product: Product | null, searching: boolean): LeadActivity {
  if (product === null) {
    return "not_described";
  }

  if (product.status === "needs_description") {
    return "needs_description";
  }

  if (product.status === "paused") {
    return "paused";
  }

  if (product.status === "building") {
    return "reading_website";
  }

  return searching ? "searching" : "watching";
}

function toLeadHead(
  lead: LeadWithContext,
  grades: readonly SignalGradeWithSignal[],
  company: Company | undefined,
): LeadHeadDto {
  const { person } = lead;

  return {
    id: lead.id,
    status: lead.status,
    score: lead.topScore,
    foundAt: lead.createdAt.toISOString(),
    name: leadTitleOf(lead, company),
    photoUrl: person?.avatarUrl ?? null,
    role: leadPositionOf(lead),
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
  grades: readonly SignalGradeWithSignal[],
  company: Company | undefined,
  template: OwnTemplate | null = null,
): LeadSummaryDto {
  const { topSignal } = lead;

  return {
    ...toLeadHead(lead, grades, company),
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

function webHref(url: string | null): string | null {
  return parseWebUrl(url ?? "")?.href ?? null;
}

function toLeadSignal(signal: Signal, grade?: SignalGradeWithSignal): LeadSignalDto {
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

function signalsOf(
  { topSignal }: LeadWithContext,
  grades: readonly SignalGradeWithSignal[],
): LeadSignalDto[] {
  const signals = grades.map((grade) => toLeadSignal(grade.signal, grade));

  return signals.length === 0 && topSignal !== null
    ? [toLeadSignal(topSignal)]
    : signals.toSorted((left, right) => right.postedAt.localeCompare(left.postedAt));
}

export function toLeadMessages(
  { sentChannel, sentText }: Pick<LeadWithContext, "sentChannel" | "sentText">,
  inUse: MessagesInUse,
): LeadMessageDto[] {
  const messages = inUse.messages.flatMap(({ channel, sendTo: address, subject, text }) => {
    const sent = sentText !== null && channel === sentChannel;
    const isEmail = channel === messageChannels.email;
    const sendTo = isEmail ? address : webHref(address);
    const shownText = sent ? sentText : text;

    return sent || sendTo !== null || channel === messageChannels.direct
      ? [{ channel, sendTo, sent, subject: shownText === text ? subject : null, text: shownText }]
      : [];
  });

  return sentChannel === null || sentText === null || messages.some(({ sent }) => sent)
    ? messages
    : [
        { channel: sentChannel, sendTo: null, sent: true, subject: null, text: sentText },
        ...messages,
      ];
}

function toLeadDetails(
  lead: LeadWithContext,
  grades: readonly SignalGradeWithSignal[],
  company: Company | undefined,
  template: OwnTemplate | null,
  { state: draft, tasks }: DueDraft,
): LeadDetailsDto {
  const inUse = messagesInUse(lead, company, template);
  const messages = toLeadMessages(lead, inUse);
  const isBeingReplaced = draft === null || draft === "drafting";

  return {
    ...toLeadHead(lead, grades, company),
    companyIndustry: cleanUntrustedField(company?.industry),
    companyLocation: cleanUntrustedField(company?.location ?? company?.country),
    companySize: cleanUntrustedField(company?.size),
    companyWebsite: company?.domain ?? knownCompanyOf(lead).domain,
    draft,
    location: cleanUntrustedField(lead.person?.location),
    messages: isBeingReplaced
      ? messages.filter(({ channel }) => !tasks.some((task) => task.channel === channel))
      : messages,
    profileUrl: profileUrlOf(lead),
    signals: signalsOf(lead, grades),
    templateIssue: inUse.issue,
  };
}

function withoutContact(lead: LeadDetailsDto): LeadDetailsDto {
  return {
    ...lead,
    companyWebsite: null,
    draft: null,
    messages: [],
    profileUrl: null,
    signals: [],
    templateIssue: null,
  };
}

export class LeadService {
  public async find(organizationId: string, leadId: string): Promise<LeadDetailsDto> {
    const [lead, product] = await Promise.all([
      this.storedLead(organizationId, leadId),
      repositories.product.findByOrganizationId(organizationId),
    ]);
    const [grades, companies, template, draft] = await Promise.all([
      repositories.signalGrade.listByLeadIds([lead.id]),
      companiesOf([lead]),
      ownTemplateOf(product),
      dueDraftOf(lead, product),
    ]);

    return toLeadDetails(lead, grades, companies.get(lead.id), template, draft);
  }

  public async open(
    organizationId: string,
    leadId: string,
    { retry: isRetry }: OpenLeadBody,
  ): Promise<LeadDetailsDto> {
    await requestDraft(await this.storedLead(organizationId, leadId), { isRetry });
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
    await this.storedLead(organizationId, leadId);

    if (!(await setLeadStatus(organizationId, leadId, status))) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
    }

    return this.find(organizationId, leadId);
  }

  public async countWaiting(organizationId: string): Promise<number> {
    const counts = await repositories.lead.countByStatus(organizationId);
    return counts.new + counts.ready;
  }

  public async list({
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
      organizationId,
      scores: scores.map((level) => aiScoreBands[level]),
      search: searchable(cleanUntrustedText(search, leadSearch.MAX_LENGTH)) || null,
      sources,
    };
    const isNarrowed = match.search !== null || scores.length > 0 || sources.length > 0;
    const [product, counts, narrowed, searching] = await Promise.all([
      repositories.product.findByOrganizationId(organizationId),
      repositories.lead.countByStatus(organizationId),
      isNarrowed ? repositories.lead.countMatching(match) : null,
      areFirstSearchesRunning(organizationId),
    ]);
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
    const [grades, companies, template, setupIssue] = await Promise.all([
      repositories.signalGrade.listByLeadIds(leads.map(({ id }) => id)),
      companiesOf(leads),
      ownTemplateOf(product),
      product === null ? null : setupIssueOf(product),
    ]);
    const gradesOf = Map.groupBy(grades, ({ leadId }) => leadId);

    return {
      activity: activityOf(product, searching),
      setupIssue,
      counts,
      matching,
      leads: leads.map((lead) =>
        toLeadSummary(lead, gradesOf.get(lead.id) ?? [], companies.get(lead.id), template),
      ),
      page: shownPage,
      pageSize: PAGE_SIZE,
      total,
    };
  }

  private async storedLead(organizationId: string, leadId: string): Promise<LeadWithContext> {
    const lead = await repositories.lead.findByIdAndOrganizationId(leadId, organizationId);

    if (lead === null) {
      throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
    }

    return lead;
  }
}
