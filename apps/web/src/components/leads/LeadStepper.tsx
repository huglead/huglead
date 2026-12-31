"use client";

import { ChevronLeftIcon, ChevronRightIcon, PencilSquareIcon } from "@heroicons/react/24/outline";
import { ButtonIcon, CloseButton, cn } from "@huglead/ui";
import type { ComponentType, Ref } from "react";
import type { LeadNeighbours, LeadStep } from "../../lib/lead-neighbours";

interface StepButtonProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onStep: (step: LeadStep) => void;
  step: LeadStep | null;
}

interface LeadStepperProps {
  className?: string;
  editRef: Ref<HTMLButtonElement>;
  neighbours: LeadNeighbours;
  onClose: () => void;
  onEdit: (() => void) | null;
  onStep: (step: LeadStep) => void;
}

function StepButton({ icon: Icon, label, onStep, step }: Readonly<StepButtonProps>) {
  return (
    <ButtonIcon
      aria-label={label}
      onClick={() => {
        if (step !== null) {
          onStep(step);
        }
      }}
      softDisabled={step === null}
    >
      <Icon className="size-4" />
    </ButtonIcon>
  );
}

export function LeadStepper({
  className,
  editRef,
  neighbours: { next, previous },
  onClose,
  onEdit,
  onStep,
}: Readonly<LeadStepperProps>) {
  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      <StepButton icon={ChevronLeftIcon} label="Previous lead" onStep={onStep} step={previous} />
      <StepButton icon={ChevronRightIcon} label="Next lead" onStep={onStep} step={next} />
      {onEdit === null ? (
        <span aria-hidden="true" className="size-7" />
      ) : (
        <ButtonIcon aria-haspopup="dialog" aria-label="Edit details" onClick={onEdit} ref={editRef}>
          <PencilSquareIcon aria-hidden="true" className="size-4" />
        </ButtonIcon>
      )}
      <CloseButton onClick={onClose} />
    </div>
  );
}
