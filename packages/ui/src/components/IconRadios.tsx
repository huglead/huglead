"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ComponentType, SVGProps } from "react";
import { cn, touchTarget } from "../utils.js";

export interface IconRadioOption<Value extends string> {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  value: Value;
}

export interface IconRadiosProps<Value extends string> {
  className?: string;
  label: string;
  onValueChange: (value: Value) => void;
  options: ReadonlyArray<IconRadioOption<Value>>;
  value: Value;
}

export function IconRadios<Value extends string>({
  className,
  label,
  onValueChange,
  options,
  value,
}: Readonly<IconRadiosProps<Value>>) {
  return (
    <RadioGroup
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center rounded-full p-0.5 inset-ring inset-ring-border-strong",
        className,
      )}
      onValueChange={(next: Value) => onValueChange(next)}
      value={value}
    >
      {options.map(({ icon: Icon, label: optionLabel, value: optionValue }) => (
        <Radio.Root
          aria-label={optionLabel}
          className={cn(
            touchTarget,
            "pointer-coarse:before:w-full",
            "relative grid size-6.5 shrink-0 cursor-pointer place-items-center rounded-full",
            "text-fg-subtle transition-[background-color,color] duration-150 ease-quick hover:text-fg",
            "data-checked:bg-bg-control data-checked:text-fg data-checked:inset-ring data-checked:inset-ring-border-strong",
            "focus-visible:outline-2 focus-visible:outline-accent",
          )}
          key={optionValue}
          title={optionLabel}
          value={optionValue}
        >
          <Icon aria-hidden="true" className="size-4" />
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
