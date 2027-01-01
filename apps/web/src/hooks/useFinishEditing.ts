"use client";

import { useState } from "react";
import { useRunSequence } from "./useRunSequence";
import type { CampaignOfSequence } from "./useSequence";
import type { SequenceDesk } from "./useSequenceDesk";

interface UseFinishEditingResult {
  finish: () => Promise<void>;
  isFinishing: boolean;
}

/** Saves what is still being typed, and lets the sequence go on with it. */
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
