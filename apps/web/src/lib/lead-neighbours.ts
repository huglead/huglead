import type { LeadListDto, LeadSummaryDto } from "@huglead/shared/dtos";

export interface LeadStep {
  leadId: string;
  page: number;
}

export interface LeadNeighbours {
  next: LeadStep | null;
  previous: LeadStep | null;
}

type ListedLeads = ReadonlyArray<Pick<LeadSummaryDto, "id">>;

interface LeadPages {
  after: ListedLeads | undefined;
  before: ListedLeads | undefined;
  list: Pick<LeadListDto, "page"> & { leads: ListedLeads };
  page: number;
  shown: ListedLeads;
}

interface MissingPages {
  after: boolean;
  before: boolean;
}

export const NO_NEIGHBOURS: LeadNeighbours = { next: null, previous: null };

function stepTo(lead: Pick<LeadSummaryDto, "id"> | undefined, page: number): LeadStep | null {
  return lead === undefined ? null : { leadId: lead.id, page };
}

export function neighbourPages(
  leadId: string | null,
  shown: ListedLeads,
  { page, pageSize, total }: Pick<LeadListDto, "page" | "pageSize" | "total">,
): MissingPages {
  const index = shown.findIndex(({ id }) => id === leadId);

  return {
    after: index >= 0 && index === shown.length - 1 && page * pageSize < total,
    before: index === 0 && page > 1,
  };
}

export function leadNeighbours(
  leadId: string,
  { after = [], before = [], list, page, shown }: LeadPages,
): LeadNeighbours {
  const index = shown.findIndex(({ id }) => id === leadId);

  if (index === -1) {
    return NO_NEIGHBOURS;
  }

  const listedIds = new Set(list.leads.map(({ id }) => id));
  const shownIds = new Set(shown.map(({ id }) => id));
  const isElsewhere = ({ id }: Pick<LeadSummaryDto, "id">) => !shownIds.has(id);
  const [previous, next] = [shown[index - 1], shown[index + 1]].map((lead) =>
    stepTo(lead, lead !== undefined && listedIds.has(lead.id) ? list.page : page),
  );

  return {
    next: next ?? stepTo(after.find(isElsewhere), list.page + 1),
    previous: previous ?? stepTo(before.findLast(isElsewhere), list.page - 1),
  };
}
