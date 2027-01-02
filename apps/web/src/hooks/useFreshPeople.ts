"use client";

import { queryKeys } from "@huglead/shared/constants";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { CampaignOfSequence } from "./useSequence";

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
