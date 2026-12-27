"use client";

import type { LeadDetailsDto, LeadListDto, LeadSummaryDto } from "@huglead/shared/dtos";
import { useState } from "react";
import { addChangedLead, type ChangedLead } from "../lib/changed-leads";
import { leadsHref, type LeadsView } from "../lib/leads-view";
import { withPickedLeads } from "../lib/picked-leads";

interface FetchedLeads {
  data: LeadListDto | undefined;
  dataUpdatedAt: number;
  isPlaceholderData: boolean;
}

interface UseShownLeads {
  answeredView: LeadsView;
  onChanged: (lead: LeadDetailsDto) => void;
  onPickStatus: (leadId: string) => void;
  shown: LeadSummaryDto[];
}

interface ViewChanges {
  changed: ChangedLead[];
  pickedIds: string[];
  /** The leads opened since the panel is there: its arrows need them to keep their place. */
  seenIds: string[];
  viewKey: string;
}

const NEVER_CHANGED = 0;

function noChanges(viewKey: string): ViewChanges {
  return { changed: [], pickedIds: [], seenIds: [], viewKey };
}

function viewKeyOf(view: LeadsView): string {
  return leadsHref("", { ...view, leadId: null });
}

export function useShownLeads(
  { data: list, dataUpdatedAt, isPlaceholderData }: FetchedLeads,
  view: LeadsView,
): UseShownLeads {
  const viewKey = viewKeyOf(view);
  const [answeredView, setAnsweredView] = useState(view);
  const [changes, setChanges] = useState(() => noChanges(viewKey));

  if (list !== undefined && !isPlaceholderData && viewKeyOf(answeredView) !== viewKey) {
    setAnsweredView(view);
  }

  const { leadId } = view;
  const { changed, pickedIds, seenIds } = changes;
  const { leads = [], page = 1, pageSize = 0 } = list ?? {};
  const start = (page - 1) * pageSize;
  const shown = withPickedLeads({ fetchedAt: dataUpdatedAt, leads, start }, changed, [
    ...pickedIds,
    ...seenIds,
  ]);
  const opened = shown.find(({ id }) => id === leadId);

  if (changes.viewKey !== viewKey) {
    setChanges(noChanges(viewKey));
  } else if (leadId === null && seenIds.length > 0) {
    setChanges({
      ...changes,
      changed: changed.filter(({ changedAt }) => changedAt !== NEVER_CHANGED),
      seenIds: [],
    });
  } else if (opened !== undefined && !seenIds.includes(opened.id) && !isPlaceholderData) {
    setChanges({
      ...changes,
      changed: changed.some(({ lead }) => lead.id === opened.id)
        ? changed
        : addChangedLead(changed, { leads: shown, start }, opened, NEVER_CHANGED),
      seenIds: [...seenIds, opened.id],
    });
  }

  return {
    answeredView,
    onChanged: (lead) => {
      const changedAt = Date.now();

      setChanges((current) =>
        current.viewKey === viewKey && !isPlaceholderData
          ? {
              ...current,
              changed: addChangedLead(current.changed, { leads: shown, start }, lead, changedAt),
            }
          : current,
      );
    },
    onPickStatus: (pickedId) => {
      setChanges((current) => ({ ...current, pickedIds: [...current.pickedIds, pickedId] }));
    },
    shown,
  };
}
