"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ComponentType, SVGProps } from "react";
import { cn, touchTarget } from "../utils.js";
import { pressMotion } from "./button-styles.js";

export interface SegmentOption<Value extends string> {
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  value: Value;
}

export interface SegmentedControlProps<Value extends string> {
  label: string;
  onValueChange: (value: Value) => void;
  options: ReadonlyArray<SegmentOption<Value>>;
  value: Value;
}

export function SegmentedControl<Value extends string>({
  label,
  onValueChange,
  options,
  value,
}: Readonly<SegmentedControlProps<Value>>) {
  return (
    <RadioGroup
      aria-label={label}
      className="flex gap-0.5 self-start rounded-note bg-bg-chip p-0.75"
      onValueChange={(next: Value) => onValueChange(next)}
      value={value}
    >
      {options.map(({ icon: Icon, label: optionLabel, value: optionValue }) => (
        <Radio.Root
          className={cn(
            touchTarget,
            pressMotion,
            "group/segment inline-flex h-7.5 cursor-pointer items-center justify-center gap-1.5",
            "rounded-[calc(var(--radius-note)-3px)] px-3 text-label/5 font-medium whitespace-nowrap",
            "text-fg-muted select-none hover:text-fg",
            "data-checked:bg-bg-control data-checked:text-fg data-checked:shadow-nav",
            "focus-visible:outline-2 focus-visible:outline-accent",
          )}
          key={optionValue}
          value={optionValue}
        >
          {Icon === undefined ? null : (
            <Icon
              aria-hidden="true"
              className="size-4 shrink-0 group-data-checked/segment:text-accent"
            />
          )}
          {optionLabel}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
