"use client";

import { Menu } from "@base-ui/react/menu";
import { CheckIcon, ChevronDownIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import { cn } from "../utils.js";
import { trimToCap } from "./cap-trim.js";
import { type ChipColor, chipButtonStyles } from "./Chip.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

export interface ChipMenuOption<Value extends string> {
  label: string;
  value: Value;
}

export interface ChipMenuProps<Value extends string> {
  align?: "end" | "start";
  "aria-label": string;
  children: ReactNode;
  className?: string;
  color?: ChipColor;
  onPick: (value: Value) => void;
  options: ReadonlyArray<ChipMenuOption<Value>>;
  showsChevron?: boolean;
  value: Value | null;
}

export function ChipMenu<Value extends string>({
  align = "end",
  "aria-label": ariaLabel,
  children,
  className,
  color = "neutral",
  onPick,
  options,
  showsChevron = false,
  value,
}: Readonly<ChipMenuProps<Value>>) {
  return (
    <Menu.Root>
      <Menu.Trigger className={cn(chipButtonStyles(color), "group/chip", className)}>
        {trimToCap(children)}
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "stroke-2",
            showsChevron
              ? "size-3!"
              : cn(
                  "hidden group-hover/chip:block group-focus-visible/chip:block",
                  "group-data-popup-open/chip:block max-md:block pointer-coarse:block",
                ),
          )}
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          align={align}
          className="z-200 outline-none"
          collisionPadding={SCREEN_EDGE_GAP}
          sideOffset={8}
        >
          <Menu.Popup aria-label={ariaLabel} className={cn(listPopupStyles, "w-45")}>
            <Menu.RadioGroup
              className="flex flex-col gap-px"
              onValueChange={(picked: Value) => onPick(picked)}
              value={value}
            >
              {options.map((option) => (
                <Menu.RadioItem
                  className={cn(
                    listOptionStyles,
                    "justify-between data-checked:bg-accent-wash data-checked:font-medium",
                  )}
                  closeOnClick
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                  <Menu.RadioItemIndicator className="flex">
                    <CheckIcon className="size-4 text-accent" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
