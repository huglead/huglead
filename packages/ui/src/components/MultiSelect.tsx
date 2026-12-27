"use client";

import { Select as BaseSelect } from "@base-ui/react/select";
import { CheckIcon, ChevronUpDownIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import { cn } from "../utils.js";
import {
  checkboxStyles,
  TICK_STROKE_WIDTH,
  tickDrawBase,
  tickDrawnWhenChecked,
} from "./checkbox-styles.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";
import { selectBoxStyles, selectSizeStyles } from "./select-styles.js";

export interface MultiSelectOption<T extends string> {
  face?: ReactNode;
  label: string;
  value: T;
}

export interface MultiSelectProps<T extends string> {
  className?: string;
  onValuesChange: (values: T[]) => void;
  options: readonly MultiSelectOption<T>[];
  placeholder: string;
  values: readonly T[];
}

function OptionCheckbox({ checked }: Readonly<{ checked: boolean }>) {
  return (
    <span
      aria-hidden="true"
      className={cn(checkboxStyles, "size-4.5")}
      data-checked={checked ? "" : undefined}
    >
      <CheckIcon
        className={cn(tickDrawBase, "size-3", tickDrawnWhenChecked)}
        strokeWidth={TICK_STROKE_WIDTH}
      />
    </span>
  );
}

export function MultiSelect<T extends string>({
  className,
  onValuesChange,
  options,
  placeholder,
  values,
}: Readonly<MultiSelectProps<T>>) {
  const picked = options.filter(({ value }) => values.includes(value));

  return (
    <BaseSelect.Root
      items={options}
      modal={false}
      multiple
      onValueChange={(next) =>
        onValuesChange(
          options.filter(({ value }) => next.includes(value)).map(({ value }) => value),
        )
      }
      value={picked.map(({ value }) => value)}
    >
      <BaseSelect.Trigger
        className={cn(
          "inline-flex cursor-pointer items-center justify-between outline-none",
          "transition-[background-color,box-shadow] duration-150 ease-quick",
          selectSizeStyles.md,
          selectBoxStyles,
          "focus-visible:ring-2 focus-visible:ring-accent",
          "data-popup-open:ring-2 data-popup-open:ring-accent",
          className,
        )}
      >
        <BaseSelect.Value className="min-w-0 truncate text-left">
          {picked.length === 0 ? placeholder : picked.map(({ label }) => label).join(", ")}
        </BaseSelect.Value>
        <BaseSelect.Icon className="flex shrink-0">
          <ChevronUpDownIcon className="size-4 text-fg-muted" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner alignItemWithTrigger={false} className="z-200" sideOffset={8}>
          <BaseSelect.Popup className={cn(listPopupStyles, "max-h-96")}>
            {options.map(({ face, label, value }) => (
              <BaseSelect.Item className={listOptionStyles} key={value} label={label} value={value}>
                <OptionCheckbox checked={values.includes(value)} />
                <BaseSelect.ItemText className="flex min-w-0 items-center gap-2">
                  {face ?? label}
                </BaseSelect.ItemText>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
