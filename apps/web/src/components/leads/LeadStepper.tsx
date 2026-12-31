import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { ButtonIcon } from "@huglead/ui";
import type { ComponentType } from "react";
import type { LeadNeighbours, LeadStep } from "../../lib/lead-neighbours";

interface StepButtonProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onStep: (step: LeadStep) => void;
  step: LeadStep | null;
}

interface LeadStepperProps {
  neighbours: LeadNeighbours;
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
      size="md"
      softDisabled={step === null}
    >
      <Icon />
    </ButtonIcon>
  );
}

export function LeadStepper({
  neighbours: { next, previous },
  onStep,
}: Readonly<LeadStepperProps>) {
  return (
    <div className="-ml-1.5 flex items-center gap-0.5">
      <StepButton icon={ChevronLeftIcon} label="Previous lead" onStep={onStep} step={previous} />
      <StepButton icon={ChevronRightIcon} label="Next lead" onStep={onStep} step={next} />
    </div>
  );
}
