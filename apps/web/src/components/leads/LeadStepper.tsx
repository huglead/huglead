"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { ButtonIcon, CloseButton, cn } from "@huglead/ui";
import type { ComponentType } from "react";
import type { LeadNeighbours, LeadStep } from "../../lib/lead-neighbours";

interface StepButtonProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onStep: (step: LeadStep) => void;
  step: LeadStep | null;
}

interface LeadStepperProps {
  className?: string;
  neighbours: LeadNeighbours;
  onClose: () => void;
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
  neighbours: { next, previous },
  onClose,
  onStep,
}: Readonly<LeadStepperProps>) {
  return (
    <div className={cn("flex items-center gap-0.5", className)}>
      <StepButton icon={ChevronLeftIcon} label="Previous lead" onStep={onStep} step={previous} />
      <StepButton icon={ChevronRightIcon} label="Next lead" onStep={onStep} step={next} />
      <CloseButton onClick={onClose} />
    </div>
  );
}
