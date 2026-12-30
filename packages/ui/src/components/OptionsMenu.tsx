"use client";

import { Menu } from "@base-ui/react/menu";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "../utils.js";
import { ButtonIcon } from "./ButtonIcon.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

export interface MenuOption {
  icon: ReactNode;
  isDanger?: boolean;
  isDisabled?: boolean;
  label: string;
  onPick: () => void;
}

export interface OptionsMenuProps {
  "aria-label": string;
  focusAfterPick?: () => HTMLElement | null;
  onOpenChange?: (isOpen: boolean) => void;
  options: readonly MenuOption[];
  trigger?: ReactElement;
}

export function OptionsMenu({
  "aria-label": ariaLabel,
  focusAfterPick,
  onOpenChange,
  options,
  trigger,
}: Readonly<OptionsMenuProps>) {
  const [isOpen, setIsOpen] = useState(false);
  const hasPicked = useRef(false);

  const changeOpen = (nextOpen: boolean) => {
    if (nextOpen) {
      hasPicked.current = false;
    }

    setIsOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  return (
    <Menu.Root onOpenChange={changeOpen} open={isOpen}>
      <Menu.Trigger
        aria-label={ariaLabel}
        render={
          trigger ?? (
            <ButtonIcon active={isOpen} size="base">
              <EllipsisHorizontalIcon />
            </ButtonIcon>
          )
        }
      />
      <Menu.Portal>
        <Menu.Positioner
          align="end"
          className="z-200 outline-none"
          collisionPadding={SCREEN_EDGE_GAP}
          sideOffset={4}
        >
          <Menu.Popup
            className={cn(listPopupStyles, "min-w-46")}
            finalFocus={() => (hasPicked.current ? focusAfterPick?.() : null) ?? true}
          >
            {options.map(({ icon, isDanger = false, isDisabled = false, label, onPick }) => (
              <Menu.Item
                className={cn(
                  listOptionStyles,
                  "[&>[data-slot=icon]]:size-4.5 [&>[data-slot=icon]]:shrink-0",
                  isDanger ? "text-danger data-highlighted:bg-danger-note" : "",
                )}
                disabled={isDisabled}
                key={label}
                onClick={() => {
                  hasPicked.current = true;
                  onPick();
                }}
              >
                {icon}
                {label}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
