"use client";

import type { LeadDetailsDto, LeadListDto, LeadSummaryDto } from "@huglead/shared/dtos";
import { useState } from "react";
import { addChangedLead, type ChangedLead, withChangedLeads } from "../lib/changed-leads";
import { leadsHref, type LeadsView } from "../lib/leads-view";

interface FetchedLeads {
  data: LeadListDto | undefined;
  dataUpdatedAt: number;
  isPlaceholderData: boolean;
}

interface UseShownLeads {
  answeredView: LeadsView;
  onChanged: (lead: LeadDetailsDto) => void;
  shown: LeadSummaryDto[];
}

interface ViewChanges {
  changed: ChangedLead[];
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
  const [changes, setChanges] = useState<ViewChanges>({ changed: [], viewKey });

  if (changes.viewKey !== viewKey) {
    setChanges({ changed: [], viewKey });
  }

  if (list !== undefined && !isPlaceholderData && viewKeyOf(answeredView) !== viewKey) {
    setAnsweredView(view);
  }

  const shown = withChangedLeads(list?.leads ?? [], changes.changed, dataUpdatedAt);

  return {
    answeredView,
    onChanged: (lead) => {
      const changedAt = Date.now();

      setChanges((current) =>
        current.viewKey === viewKey && !isPlaceholderData
          ? { changed: addChangedLead(current.changed, shown, lead, changedAt), viewKey }
          : current,
      );
    },
    shown,
  };
}
