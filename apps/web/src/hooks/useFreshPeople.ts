"use client";

import { queryKeys } from "@huglead/shared/constants";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { CampaignOfSequence } from "./useSequence";

/** The open list and lead are read again with the counts, so that they always belong together. */
export function useFreshPeople(
  { campaignId, organizationId }: CampaignOfSequence,
  countedAt: number,
): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    const queryKey = queryKeys.organizationSequence(organizationId, campaignId);
    const { length } = queryKey;

    void queryClient.invalidateQueries({
      predicate: ({ queryKey: key }) => key.length > length,
      queryKey,
    });
  }, [campaignId, countedAt, organizationId, queryClient]);
}
