"use client";

import { Menu } from "@base-ui/react/menu";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "../utils.js";
import { ButtonIcon } from "./ButtonIcon.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

interface BaseMenuOption {
  icon: ReactNode;
  label: string;
}

interface MenuAction extends BaseMenuOption {
  href?: never;
  isDanger?: boolean;
  isDisabled?: boolean;
  onPick: () => void;
}

interface MenuLink extends BaseMenuOption {
  href: string;
}

export type MenuOption = MenuAction | MenuLink;

export interface MenuOptionGroup {
  heading: ReactNode;
  id: string;
  options: readonly MenuOption[];
}

export interface OptionsMenuProps {
  "aria-label": string;
  focusAfterPick?: () => HTMLElement | null;
  groups?: readonly MenuOptionGroup[];
  onOpenChange?: (isOpen: boolean) => void;
  options?: readonly MenuOption[];
  trigger?: ReactElement;
}

interface OptionItemsProps {
  onPicked: () => void;
  options: readonly MenuOption[];
}

const optionStyles = cn(
  listOptionStyles,
  "[&>[data-slot=icon]]:size-4.5 [&>[data-slot=icon]]:shrink-0",
);

function OptionItems({ onPicked, options }: Readonly<OptionItemsProps>) {
  return options.map((option) => {
    const { icon, label } = option;

    if (option.href !== undefined) {
      return (
        <Menu.LinkItem className={optionStyles} closeOnClick href={option.href} key={label}>
          {icon}
          {label}
        </Menu.LinkItem>
      );
    }

    const { isDanger = false, isDisabled = false, onPick } = option;

    return (
      <Menu.Item
        className={cn(optionStyles, isDanger ? "text-danger data-highlighted:bg-danger-note" : "")}
        disabled={isDisabled}
        key={label}
        onClick={() => {
          onPicked();
          onPick();
        }}
      >
        {icon}
        {label}
      </Menu.Item>
    );
  });
}

export function OptionsMenu({
  "aria-label": ariaLabel,
  focusAfterPick,
  groups = [],
  onOpenChange,
  options = [],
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

  const markPicked = () => {
    hasPicked.current = true;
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
            {groups.map(({ heading, id, options: grouped }) => (
              <Menu.Group
                className={cn(
                  "flex flex-col gap-px",
                  "not-first:mt-1.5 not-first:border-t not-first:border-border not-first:pt-1.5",
                )}
                key={id}
              >
                <Menu.GroupLabel className="max-w-64 px-2.5 pt-1.5 pb-2 wrap-anywhere">
                  {heading}
                </Menu.GroupLabel>
                <OptionItems onPicked={markPicked} options={grouped} />
              </Menu.Group>
            ))}
            <OptionItems onPicked={markPicked} options={options} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
