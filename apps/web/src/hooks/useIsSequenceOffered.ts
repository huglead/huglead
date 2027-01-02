"use client";

import { offersSequence } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useSequences } from "./useSequences";

export function useIsSequenceOffered(organizationId: string): boolean {
  const isAfterPageData = useAfterPageData();
  const { data: sequences } = useSequences(organizationId, { enabled: isAfterPageData });

  return offersSequence(sequences);
}
