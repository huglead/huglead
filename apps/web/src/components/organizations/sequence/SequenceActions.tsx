"use client";

import {
  ArrowUturnLeftIcon,
  ArrowUturnRightIcon,
  CheckIcon,
  PlayIcon,
} from "@heroicons/react/24/outline";
import { ActionHint, Button, ButtonIcon } from "@huglead/ui";
import type { RefObject } from "react";

interface SequenceActionsProps {
  canRedo: boolean;
  canUndo: boolean;
  doneRef: RefObject<HTMLButtonElement | null>;
  isEditing: boolean;
  isFinishing: boolean;
  onCheck: () => void;
  onRedo: () => void;
  onUndo: () => void;
}

export function SequenceActions({
  canRedo,
  canUndo,
  doneRef,
  isEditing,
  isFinishing,
  onCheck,
  onRedo,
  onUndo,
}: Readonly<SequenceActionsProps>) {
  const isUndoOff = !canUndo || isFinishing;
  const isRedoOff = !canRedo || isFinishing;

  return (
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      <ActionHint hint="Undo">
        <ButtonIcon
          aria-label="Undo"
          onClick={isUndoOff ? undefined : onUndo}
          size="md"
          softDisabled={isUndoOff}
          variant="sky"
        >
          <ArrowUturnLeftIcon />
        </ButtonIcon>
      </ActionHint>
      <ActionHint hint="Redo">
        <ButtonIcon
          aria-label="Redo"
          onClick={isRedoOff ? undefined : onRedo}
          size="md"
          softDisabled={isRedoOff}
          variant="sky"
        >
          <ArrowUturnRightIcon />
        </ButtonIcon>
      </ActionHint>
      {isEditing ? (
        <Button onClick={onCheck} ref={doneRef} status={isFinishing ? "pending" : "idle"}>
          <CheckIcon aria-hidden="true" />
          Done
        </Button>
      ) : (
        <Button aria-label="Check and start" onClick={onCheck}>
          <PlayIcon aria-hidden="true" />
          <span className="max-[30rem]:hidden">Check and start</span>
          <span className="min-[30rem]:hidden">Check</span>
        </Button>
      )}
    </div>
  );
}
