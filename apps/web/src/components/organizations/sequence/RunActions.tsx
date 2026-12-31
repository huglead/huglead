"use client";

import { PauseIcon, PlayIcon } from "@heroicons/react/24/outline";
import type { SequenceStatus } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import { useRunSequence } from "../../../hooks/useRunSequence";
import type { CampaignOfSequence } from "../../../hooks/useSequence";

interface RunActionsProps extends CampaignOfSequence {
  status: SequenceStatus;
}

export function RunActions({ status, ...campaign }: Readonly<RunActionsProps>) {
  const { isPending, mutate: run } = useRunSequence(campaign);

  const switchTo = (next: "paused" | "running") => {
    if (!isPending) {
      run({ status: next });
    }
  };

  return status === "paused" ? (
    <Button onClick={() => switchTo("running")} softDisabled={isPending}>
      <PlayIcon aria-hidden="true" />
      Resume
    </Button>
  ) : (
    <Button
      aria-label="Pause"
      className="max-sm:w-9 max-sm:px-0"
      color="neutral"
      onClick={() => switchTo("paused")}
      softDisabled={isPending}
      variant="outline"
    >
      <PauseIcon aria-hidden="true" />
      <span className="max-sm:hidden">Pause</span>
    </Button>
  );
}
