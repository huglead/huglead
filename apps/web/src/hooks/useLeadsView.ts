"use client";

import { useSearchParams } from "next/navigation";
import { useRef } from "react";
import { leadsHref, readLeadsView, type LeadsView } from "../lib/leads-view";

interface UseLeadsView {
  closeLead: () => void;
  openLead: (leadId: string) => void;
  search: (text: string) => void;
  show: (change: Partial<Omit<LeadsView, "leadId" | "page">>) => void;
  view: LeadsView;
}

function currentView(): LeadsView {
  return readLeadsView(new URLSearchParams(window.location.search));
}

export function useLeadsView(organizationSlug: string): UseLeadsView {
  const view = readLeadsView(useSearchParams());
  const isOpenedHere = useRef(false);

  return {
    closeLead: () => {
      if (isOpenedHere.current) {
        isOpenedHere.current = false;
        window.history.back();
        return;
      }

      window.history.replaceState(
        null,
        "",
        leadsHref(organizationSlug, { ...currentView(), leadId: null }),
      );
    },
    openLead: (leadId) => {
      isOpenedHere.current = true;
      window.history.pushState(null, "", leadsHref(organizationSlug, { ...currentView(), leadId }));
    },
    search: (text) => {
      const shown = currentView();

      if (text !== shown.search) {
        window.history.replaceState(
          null,
          "",
          leadsHref(organizationSlug, { ...shown, page: 1, search: text }),
        );
      }
    },
    show: (change) => {
      window.history.pushState(
        null,
        "",
        leadsHref(organizationSlug, { ...currentView(), ...change, leadId: null, page: 1 }),
      );
    },
    view,
  };
}
