"use client";

import { useEffect } from "react";
import { campaignHref, requestedCampaignId } from "../lib/campaigns";

interface LoginReturn<Confirmation> {
  confirmation: Confirmation | null;
}

export function useLoginReturn<Confirmation>(
  returned: LoginReturn<Confirmation> | null,
  confirm: (confirmation: Confirmation) => void,
): void {
  useEffect(() => {
    if (returned === null) {
      return;
    }

    const { pathname, search } = window.location;
    const campaignId = requestedCampaignId(new URLSearchParams(search));
    window.history.replaceState(null, "", campaignHref(pathname, campaignId));

    if (returned.confirmation !== null) {
      confirm(returned.confirmation);
    }
  }, [confirm, returned]);
}
