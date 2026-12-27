"use client";

import type { LeadListDto, LeadSummaryDto } from "@huglead/shared/dtos";
import {
  type LeadNeighbours,
  leadNeighbours,
  neighbourPages,
  NO_NEIGHBOURS,
} from "../lib/lead-neighbours";
import type { LeadsView } from "../lib/leads-view";
import { useLeads } from "./useLeads";

interface ListedLeads {
  isPlaceholderData: boolean;
  list: LeadListDto | undefined;
  shown: readonly LeadSummaryDto[];
}

/** Loads the page beside the shown one once the open lead is at its edge; no lead is loaded. */
export function useLeadNeighbours(
  organizationId: string,
  view: LeadsView,
  { isPlaceholderData, list, shown }: ListedLeads,
): LeadNeighbours {
  const { leadId } = view;
  const current = isPlaceholderData ? undefined : list;
  const page = current?.page ?? view.page;
  const needed =
    current === undefined
      ? { after: false, before: false }
      : neighbourPages(leadId, shown, current);
  const before = useLeads(organizationId, { ...view, page: page - 1 }, needed.before);
  const after = useLeads(organizationId, { ...view, page: page + 1 }, needed.after);

  if (leadId === null || current === undefined) {
    return NO_NEIGHBOURS;
  }

  return leadNeighbours(leadId, {
    after: needed.after && !after.isPlaceholderData ? after.data?.leads : undefined,
    before: needed.before && !before.isPlaceholderData ? before.data?.leads : undefined,
    list: current,
    page: view.page,
    shown,
  });
}
