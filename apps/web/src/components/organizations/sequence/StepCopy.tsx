"use client";

import { NoSymbolIcon } from "@heroicons/react/24/outline";
import type { SequenceStep } from "@huglead/shared/dtos";
import { entryOf, waitText } from "@huglead/shared/sequence";
import { cn } from "@huglead/ui";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import type { StepDrag } from "../../../hooks/useStepDrag";
import { CardFace, SequenceCard } from "./SequenceCard";
import { StepTile } from "./StepTile";

interface StepCopyProps {
  drag: StepDrag | null;
  ref: Ref<HTMLDivElement>;
  steps: readonly SequenceStep[];
}

export function StepCopy({ drag, ref, steps }: Readonly<StepCopyProps>) {
  const entry = drag === null ? null : entryOf(steps, drag.held.id);

  if (drag === null || drag.copy === null || entry === null || typeof document === "undefined") {
    return null;
  }

  const {
    copy,
    held: { name, reason },
    isLanding,
  } = drag;
  const { hasWait, step } = entry;

  return createPortal(
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed z-45",
        isLanding ? "transition-[translate] duration-170 ease-arrival" : "",
      )}
      ref={ref}
      style={copy}
    >
      <SequenceCard height={copy.height} look={reason === null ? "copy" : "refused"}>
        <CardFace
          isEditable
          name={name}
          tile={<StepTile type={step.type} />}
          timing={hasWait ? waitText(step.wait) : null}
        />
      </SequenceCard>
      {reason === null ? null : (
        <span
          className={cn(
            "absolute top-full left-1/2 mt-2.5 inline-flex -translate-x-1/2 items-center gap-1.5",
            "rounded-control-sm bg-danger-fill px-2.5 py-1.5 text-dense/4.5 font-medium",
            "whitespace-nowrap text-accent-fg",
          )}
        >
          <NoSymbolIcon className="size-3.5 shrink-0" />
          {reason}
        </span>
      )}
    </div>,
    document.body,
  );
}
