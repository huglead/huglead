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
  /** The leads of the next page of the list, once they are known. */
  after: ListedLeads | undefined;
  /** The leads of the previous page of the list, once they are known. */
  before: ListedLeads | undefined;
  /** The page that was answered: a lower one than asked for when that one is empty by now. */
  list: Pick<LeadListDto, "page"> & { leads: ListedLeads };
  /** The page that was asked for. */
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

/** Which pages beside this one hold a neighbour of the lead. */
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

/** A neighbouring page can overlap this one when the list moved in between. */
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
