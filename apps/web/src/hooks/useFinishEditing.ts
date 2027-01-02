"use client";

import { useState } from "react";
import { useRunSequence } from "./useRunSequence";
import type { CampaignOfSequence } from "./useSequence";
import type { SequenceDesk } from "./useSequenceDesk";

interface UseFinishEditingResult {
  finish: () => Promise<void>;
  isFinishing: boolean;
}

export function useFinishEditing(
  campaign: CampaignOfSequence,
  desk: SequenceDesk,
): UseFinishEditingResult {
  const [isSaving, setIsSaving] = useState(false);
  const { isPending, mutate: run } = useRunSequence(campaign);

  return {
    finish: async () => {
      setIsSaving(true);
      const version = await desk.saved();
      setIsSaving(false);

      if (version !== null) {
        run({ kind: "done", version });
      }
    },
    isFinishing: isSaving || isPending,
  };
}
