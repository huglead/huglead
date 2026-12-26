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
  viewKey: string;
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
  const [changes, setChanges] = useState<ViewChanges>({
    changed: [],
    pickedIds: [],
    viewKey,
  });

  if (changes.viewKey !== viewKey) {
    setChanges({ changed: [], pickedIds: [], viewKey });
  }

  if (list !== undefined && !isPlaceholderData && viewKeyOf(answeredView) !== viewKey) {
    setAnsweredView(view);
  }

  const shown = withPickedLeads(
    list?.leads ?? [],
    changes.changed,
    changes.pickedIds,
    dataUpdatedAt,
  );

  return {
    answeredView,
    onChanged: (lead) => {
      const changedAt = Date.now();

      setChanges((current) =>
        current.viewKey === viewKey && !isPlaceholderData
          ? { ...current, changed: addChangedLead(current.changed, shown, lead, changedAt) }
          : current,
      );
    },
    onPickStatus: (leadId) => {
      setChanges((current) => ({ ...current, pickedIds: [...current.pickedIds, leadId] }));
    },
    shown,
  };
}
