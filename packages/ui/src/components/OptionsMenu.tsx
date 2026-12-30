"use client";

import { Menu } from "@base-ui/react/menu";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { type ReactElement, type ReactNode, useState } from "react";
import { cn } from "../utils.js";
import { ButtonIcon } from "./ButtonIcon.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

export interface MenuOption {
  icon: ReactNode;
  isDanger?: boolean;
  label: string;
  onPick: () => void;
}

export interface OptionsMenuProps {
  "aria-label": string;
  options: readonly MenuOption[];
  trigger?: ReactElement;
}

export function OptionsMenu({
  "aria-label": ariaLabel,
  options,
  trigger,
}: Readonly<OptionsMenuProps>) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Menu.Root onOpenChange={setIsOpen} open={isOpen}>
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
          <Menu.Popup className={cn(listPopupStyles, "min-w-46")}>
            {options.map(({ icon, isDanger = false, label, onPick }) => (
              <Menu.Item
                className={cn(
                  listOptionStyles,
                  "[&>[data-slot=icon]]:size-4.5 [&>[data-slot=icon]]:shrink-0",
                  isDanger ? "text-danger data-highlighted:bg-danger-note" : "",
                )}
                key={label}
                onClick={onPick}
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
