"use client";

import { PauseIcon, PencilSquareIcon, PlayIcon } from "@heroicons/react/24/outline";
import type { SequenceStatus } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import type { RefObject } from "react";
import { useHandedFocus } from "../../../hooks/useHandedFocus";
import { useRunSequence } from "../../../hooks/useRunSequence";
import type { CampaignOfSequence } from "../../../hooks/useSequence";
import { needsNewStart } from "../../../lib/sequence-start";

interface RunActionsProps extends CampaignOfSequence {
  isOwn: boolean;
  onEdit: () => void;
  onStartAgain: () => void;
  pressedRef: RefObject<boolean>;
  status: SequenceStatus;
}

const SHORT = "max-sm:w-9 max-sm:px-0";

export function RunActions({
  isOwn,
  onEdit,
  onStartAgain,
  pressedRef,
  status,
  ...campaign
}: Readonly<RunActionsProps>) {
  const { isPending, mutate: run } = useRunSequence(campaign);
  const editRef = useHandedFocus(pressedRef, isPending);

  const edit = () => {
    if (!isPending) {
      pressedRef.current = true;
      onEdit();
      run({ kind: "edit" });
    }
  };

  const pause = () => {
    if (!isPending) {
      run({ kind: "switch", status: "paused" });
    }
  };

  const resume = () => {
    if (isPending) {
      return;
    }

    if (isOwn) {
      const asked = { kind: "switch", status: "running" } as const;
      run(asked, {
        onError: (err) => {
          if (needsNewStart(err, asked)) {
            onStartAgain();
          }
        },
      });
    } else {
      onStartAgain();
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      <Button
        aria-label="Edit steps"
        className={SHORT}
        color="neutral"
        onClick={edit}
        ref={editRef}
        softDisabled={isPending}
        variant="outline"
      >
        <PencilSquareIcon aria-hidden="true" />
        <span className="max-sm:hidden">Edit steps</span>
      </Button>
      {status === "paused" ? (
        <Button onClick={resume} softDisabled={isPending}>
          <PlayIcon aria-hidden="true" />
          Resume
        </Button>
      ) : (
        <Button
          aria-label="Pause"
          className={SHORT}
          color="neutral"
          onClick={pause}
          softDisabled={isPending}
          variant="outline"
        >
          <PauseIcon aria-hidden="true" />
          <span className="max-sm:hidden">Pause</span>
        </Button>
      )}
    </div>
  );
}
