"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContactSearchState } from "@huglead/shared/dtos";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent } from "react";

interface UseContactSearchEndInput {
  contactSearch: ContactSearchState | null;
  onEnded: () => void;
  organizationId: string;
}

/** What a search finds also changes the list behind the panel. */
export function useContactSearchEnd({
  contactSearch,
  onEnded,
  organizationId,
}: UseContactSearchEndInput): void {
  const queryClient = useQueryClient();
  const isSearching = contactSearch === "searching";
  const afterSearching = useEffectEvent(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) });
    onEnded();
  });

  useEffect(() => {
    if (!isSearching) {
      return;
    }

    return () => afterSearching();
  }, [isSearching]);
}
