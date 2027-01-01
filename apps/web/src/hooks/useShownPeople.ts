"use client";

import { campaignQueryParams, routes } from "@huglead/shared/constants";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { campaignHref, leadInSequenceHref } from "../lib/campaigns";
import type { PeoplePlace } from "../lib/sequence-people";

interface ShownPeople {
  back: (placeOfLead: PeoplePlace) => void;
  close: () => void;
  leadId: string | null;
  leftLeadId: string | null;
  openLead: (leadId: string) => void;
  place: PeoplePlace | null;
  show: (place: PeoplePlace) => void;
}

/** What the panel of a running sequence shows. An open lead is in the address, a list is not. */
export function useShownPeople(organizationSlug: string, campaignId: string): ShownPeople {
  const leadId = useSearchParams().get(campaignQueryParams.LEAD);
  const [place, setPlace] = useState<PeoplePlace | null>(null);
  const [leftLeadId, setLeftLeadId] = useState<string | null>(null);
  const hasListBehind = useRef(false);

  const leaveLead = () => {
    const isOpen = new URLSearchParams(window.location.search).has(campaignQueryParams.LEAD);

    if (isOpen && hasListBehind.current) {
      window.history.back();
    } else if (isOpen) {
      const path = routes.organizationSequence(organizationSlug);
      window.history.replaceState(null, "", campaignHref(path, campaignId));
    }

    hasListBehind.current = false;
  };

  return {
    back: (placeOfLead) => {
      setPlace(place ?? placeOfLead);
      setLeftLeadId(leadId);
      leaveLead();
    },
    close: () => {
      setPlace(null);
      leaveLead();
    },
    leadId,
    leftLeadId,
    openLead: (id) => {
      hasListBehind.current = true;
      window.history.pushState(null, "", leadInSequenceHref(organizationSlug, campaignId, id));
    },
    place,
    show: (next) => {
      setPlace(next);
      setLeftLeadId(null);
      leaveLead();
    },
  };
}
