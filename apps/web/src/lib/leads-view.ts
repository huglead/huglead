import { leadSearch, leadSortDirections, routes, time } from "@huglead/shared/constants";
import {
  AiScoreLevelSchema,
  foundLeadStatuses,
  LeadSortSchema,
  LeadStatusSchema,
  SignalSourceSchema,
  SortDirectionSchema,
  type AiScoreLevel,
  type LeadActivity,
  type LeadListDto,
  type LeadSort,
  type ShownLeadStatus,
  type SignalSource,
  type SortDirection,
} from "@huglead/shared/dtos";
import * as z from "zod";

export interface LeadOrder {
  direction: SortDirection;
  sort: LeadSort;
}

export interface LeadsView extends LeadOrder {
  campaigns: readonly string[];
  leadId: string | null;
  page: number;
  scores: readonly AiScoreLevel[];
  search: string;
  sources: readonly SignalSource[];
  statuses: readonly ShownLeadStatus[];
}

type LeadListQuery = Record<string, string> & Partial<{ dir: SortDirection; sort: LeadSort }>;

export const WORKING_REFRESH_MS = time.ONE_SECOND * 15;

const DEFAULT_SORT: LeadSort = "score";

export const defaultLeadsView: LeadsView = {
  campaigns: [],
  direction: leadSortDirections[DEFAULT_SORT],
  leadId: null,
  page: 1,
  scores: [],
  search: "",
  sort: DEFAULT_SORT,
  sources: [],
  statuses: [],
};

export const clearedLeadFilters = {
  campaigns: [],
  scores: [],
  sources: [],
  statuses: [],
} satisfies Partial<LeadsView>;

/** What the list says about a lead, in the order that they go through it. */
export const shownLeadStatuses: readonly ShownLeadStatus[] = LeadStatusSchema.options.flatMap(
  (status) => (status === "ready" ? [status, "in_sequence"] : [status]),
);

const CampaignIdSchema = z.uuid();
const PageSchema = z.coerce.number().int().positive().catch(1);
const WORKING_ACTIVITIES: ReadonlySet<LeadActivity> = new Set(["reading_website", "searching"]);

function knownValues<T extends string>(options: readonly T[], list: string | null): T[] {
  const values = new Set<string>(list?.split(","));
  return options.filter((option) => values.has(option));
}

function campaignIds(list: string | null): string[] {
  return [...new Set(list?.split(","))].filter((id) => CampaignIdSchema.safeParse(id).success);
}

export function readLeadsView(params: Pick<URLSearchParams, "get">): LeadsView {
  const sort = LeadSortSchema.catch(DEFAULT_SORT).parse(params.get("sort"));

  return {
    campaigns: campaignIds(params.get("campaign")),
    direction: SortDirectionSchema.catch(leadSortDirections[sort]).parse(params.get("dir")),
    leadId: params.get("lead") || null,
    page: PageSchema.parse(params.get("page") ?? 1),
    scores: knownValues(AiScoreLevelSchema.options, params.get("score")),
    search: (params.get("q") ?? "").slice(0, leadSearch.MAX_LENGTH).trim(),
    sort,
    sources: knownValues(SignalSourceSchema.options, params.get("source")),
    statuses: knownValues(shownLeadStatuses, params.get("status")),
  };
}

export function leadListQuery({
  campaigns,
  direction,
  page,
  scores,
  search,
  sort,
  sources,
  statuses,
}: LeadsView): LeadListQuery {
  return {
    ...(search !== "" && { q: search }),
    ...(statuses.length > 0 && { status: statuses.join(",") }),
    ...(scores.length > 0 && { score: scores.join(",") }),
    ...(sources.length > 0 && { source: sources.join(",") }),
    ...(campaigns.length > 0 && { campaign: campaigns.join(",") }),
    ...(sort !== DEFAULT_SORT && { sort }),
    ...(direction !== leadSortDirections[sort] && { dir: direction }),
    ...(page > 1 && { page: String(page) }),
  };
}

export function leadsHref(organizationSlug: string, view: LeadsView): string {
  const params = new URLSearchParams({
    ...leadListQuery(view),
    ...(view.leadId !== null && { lead: view.leadId }),
  });
  const home = routes.organizationHome(organizationSlug);

  return params.size === 0 ? home : `${home}?${params.toString().replaceAll("%2C", ",")}`;
}

export function countLeadFilters({ campaigns, scores, sources, statuses }: LeadsView): number {
  return [campaigns, scores, sources, statuses].filter((picked) => picked.length > 0).length;
}

export function isNarrowed({ campaigns, scores, search, sources, statuses }: LeadsView): boolean {
  return (
    search !== "" ||
    [campaigns, scores, sources].some((picked) => picked.length > 0) ||
    statuses.length > 1
  );
}

export function hasSeveralCampaigns({ campaigns }: Pick<LeadListDto, "campaigns">): boolean {
  return campaigns.length > 1;
}

export function showsSeveralCampaigns(
  list: Pick<LeadListDto, "campaigns">,
  { campaigns }: Pick<LeadsView, "campaigns">,
): boolean {
  return hasSeveralCampaigns(list) && campaigns.length !== 1;
}

type StatusCounts = Readonly<Record<ShownLeadStatus, number>>;

/** Leads on a step of a sequence are in no other count, so all of these add up. */
export function everyStatusCount({
  counts,
  inSequence,
}: Pick<LeadListDto, "counts" | "inSequence">): StatusCounts {
  return { ...counts, in_sequence: inSequence?.count ?? 0 };
}

export function matchingStatusCount({
  inSequence,
  matching,
}: Pick<LeadListDto, "inSequence" | "matching">): StatusCounts {
  return { ...matching, in_sequence: inSequence?.matching ?? 0 };
}

export function hasLeads(list: Pick<LeadListDto, "counts" | "inSequence">): boolean {
  return Object.values(everyStatusCount(list)).some((count) => count > 0);
}

export function shownLeadStatus({ statuses }: Pick<LeadsView, "statuses">): ShownLeadStatus | null {
  const [first = null, second] = statuses;
  return second === undefined ? first : null;
}

export function isFindingLeads({ activity, counts }: LeadListDto): boolean {
  return WORKING_ACTIVITIES.has(activity) || counts.new > 0;
}

export function countFoundLeads(counts: StatusCounts): number {
  return foundLeadStatuses.reduce((sum, status) => sum + counts[status], counts.in_sequence);
}

export function leadStatusTabs(
  list: Pick<LeadListDto, "counts" | "inSequence">,
  { statuses }: Pick<LeadsView, "statuses">,
): ShownLeadStatus[] {
  const counts = everyStatusCount(list);
  return shownLeadStatuses.filter((status) => counts[status] > 0 || statuses.includes(status));
}
