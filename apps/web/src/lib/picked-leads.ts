import type { LeadSummaryDto } from "@huglead/shared/dtos";
import { type ChangedLead, type FetchedList, withChangedLeads } from "./changed-leads";

export function withPickedLeads(
  { fetchedAt, leads, start }: FetchedList,
  changed: readonly ChangedLead[],
  pickedIds: readonly string[],
): LeadSummaryDto[] {
  const fetched = new Map(leads.map((lead) => [lead.id, lead]));
  const picked = changed.filter(({ lead }) => pickedIds.includes(lead.id));
  const keptIds = new Set(picked.map(({ lead }) => lead.id));
  const kept = picked.map(({ changedAt, index, lead }) => ({
    changedAt: Infinity,
    index,
    lead: changedAt > fetchedAt ? lead : (fetched.get(lead.id) ?? lead),
  }));

  return withChangedLeads({ fetchedAt, leads: leads.filter(({ id }) => !keptIds.has(id)), start }, [
    ...changed.filter(({ lead }) => !keptIds.has(lead.id)),
    ...kept,
  ]);
}
