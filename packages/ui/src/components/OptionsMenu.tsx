"use client";

import { Menu } from "@base-ui/react/menu";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "../utils.js";
import { ActionHint } from "./ActionHint.js";
import { ButtonIcon } from "./ButtonIcon.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

export interface MenuOption {
  hint?: string;
  icon?: ReactNode;
  isDanger?: boolean;
  isDisabled?: boolean;
  label: string;
  onPick: () => void;
  reasonAgainst?: string | null;
}

export interface OptionsMenuProps {
  align?: "center" | "end" | "start";
  "aria-label"?: string;
  className?: string;
  focusAfterPick?: () => HTMLElement | null;
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  options: readonly MenuOption[];
  sideOffset?: number;
  trigger?: ReactElement;
}

function MenuOptionItem({
  hint,
  icon,
  isDanger = false,
  isDisabled = false,
  label,
  onPick,
  reasonAgainst = null,
}: Readonly<MenuOption>) {
  const item = (
    <Menu.Item
      className={cn(
        listOptionStyles,
        "[&>[data-slot=icon]]:size-4.5 [&>[data-slot=icon]]:shrink-0",
        isDanger ? "text-danger data-highlighted:bg-danger-note" : "",
      )}
      disabled={isDisabled || reasonAgainst !== null}
      onClick={onPick}
    >
      {icon}
      <span className="whitespace-nowrap">{label}</span>
      {hint === undefined ? null : (
        <span className="ml-auto min-w-0 truncate pl-3 text-dense text-fg-muted">{hint}</span>
      )}
      {reasonAgainst === null ? null : <span className="sr-only">{reasonAgainst}</span>}
    </Menu.Item>
  );

  return reasonAgainst === null ? (
    item
  ) : (
    <ActionHint className="flex *:w-full" hint={reasonAgainst}>
      {item}
    </ActionHint>
  );
}

export function OptionsMenu({
  align = "end",
  "aria-label": ariaLabel,
  className,
  focusAfterPick,
  isOpen: isHeldOpen,
  onOpenChange,
  options,
  sideOffset = 4,
  trigger,
}: Readonly<OptionsMenuProps>) {
  const [isOwnOpen, setIsOwnOpen] = useState(false);
  const hasPicked = useRef(false);
  const isOpen = isHeldOpen ?? isOwnOpen;

  const changeOpen = (nextOpen: boolean) => {
    if (nextOpen) {
      hasPicked.current = false;
    }

    setIsOwnOpen(nextOpen);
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
          align={align}
          className="z-200 outline-none"
          collisionPadding={SCREEN_EDGE_GAP}
          sideOffset={sideOffset}
        >
          <Menu.Popup
            className={cn(listPopupStyles, "min-w-46", className)}
            finalFocus={() => (hasPicked.current ? focusAfterPick?.() : null) ?? true}
          >
            {options.map((option) => (
              <MenuOptionItem
                key={option.label}
                {...option}
                onPick={() => {
                  hasPicked.current = true;
                  option.onPick();
                }}
              />
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
