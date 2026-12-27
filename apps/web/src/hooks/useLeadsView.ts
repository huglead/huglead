"use client";

import { useSearchParams } from "next/navigation";
import { useRef } from "react";
import type { LeadStep } from "../lib/lead-neighbours";
import { leadsHref, readLeadsView, type LeadsView } from "../lib/leads-view";

interface UseLeadsView {
  closeLead: () => void;
  openLead: (leadId: string) => void;
  search: (text: string) => void;
  show: (change: Partial<Omit<LeadsView, "leadId" | "page">>) => void;
  stepLead: (step: LeadStep) => void;
  view: LeadsView;
}

function currentView(): LeadsView {
  return readLeadsView(new URLSearchParams(window.location.search));
}

export function useLeadsView(organizationSlug: string): UseLeadsView {
  const view = readLeadsView(useSearchParams());
  const openedOnPage = useRef<number | null>(null);

  return {
    closeLead: () => {
      const shown = currentView();
      const isListBehind = openedOnPage.current === shown.page;
      openedOnPage.current = null;

      if (isListBehind) {
        window.history.back();
        return;
      }

      window.history.replaceState(
        null,
        "",
        leadsHref(organizationSlug, { ...shown, leadId: null }),
      );
    },
    openLead: (leadId) => {
      const shown = currentView();
      openedOnPage.current = shown.page;
      window.history.pushState(null, "", leadsHref(organizationSlug, { ...shown, leadId }));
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
    stepLead: (step) => {
      window.history.replaceState(
        null,
        "",
        leadsHref(organizationSlug, { ...currentView(), ...step }),
      );
    },
    view,
  };
}
