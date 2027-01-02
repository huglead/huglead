"use client";

import { MinusIcon, PlusIcon } from "@heroicons/react/24/outline";
import { ButtonIcon } from "./ButtonIcon.js";

export interface StepperProps {
  label: string;
  max: number;
  min: number;
  onValueChange: (value: number) => void;
  value: number;
}

export function Stepper({ label, max, min, onValueChange, value }: Readonly<StepperProps>) {
  const stepTo = (next: number) => {
    if (next >= min && next <= max) {
      onValueChange(next);
    }
  };

  return (
    <span
      aria-label={label}
      className="inline-flex h-9 shrink-0 items-center rounded-control bg-bg-control ring ring-border-strong"
      role="group"
    >
      <ButtonIcon
        aria-label="Less"
        onClick={() => stepTo(value - 1)}
        size="base"
        softDisabled={value <= min}
      >
        <MinusIcon className="size-4!" />
      </ButtonIcon>
      <output className="min-w-7 text-center text-sm font-medium tabular-nums">{value}</output>
      <ButtonIcon
        aria-label="More"
        onClick={() => stepTo(value + 1)}
        size="base"
        softDisabled={value >= max}
      >
        <PlusIcon className="size-4!" />
      </ButtonIcon>
    </span>
  );
}
