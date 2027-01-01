"use client";

import { Menu } from "@base-ui/react/menu";
import { EllipsisHorizontalIcon } from "@heroicons/react/24/outline";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "../utils.js";
import { ActionHint } from "./ActionHint.js";
import { ButtonIcon } from "./ButtonIcon.js";
import { listOptionStyles, listPopupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

interface BaseMenuOption {
  icon?: ReactNode;
  label: string;
}

interface MenuAction extends BaseMenuOption {
  hint?: string;
  href?: never;
  isDanger?: boolean;
  isDisabled?: boolean;
  onPick: () => void;
  reasonAgainst?: string | null;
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
  align?: "center" | "end" | "start";
  "aria-label"?: string;
  className?: string;
  focusAfterPick?: () => HTMLElement | null;
  groups?: readonly MenuOptionGroup[];
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  options?: readonly MenuOption[];
  sideOffset?: number;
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

function ActionItem({
  hint,
  icon,
  isDanger = false,
  isDisabled = false,
  label,
  onPick,
  reasonAgainst = null,
}: Readonly<MenuAction>) {
  const item = (
    <Menu.Item
      className={cn(optionStyles, isDanger ? "text-danger data-highlighted:bg-danger-note" : "")}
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

function OptionItems({ onPicked, options }: Readonly<OptionItemsProps>) {
  return options.map((option) =>
    option.href === undefined ? (
      <ActionItem
        key={option.label}
        {...option}
        onPick={() => {
          onPicked();
          option.onPick();
        }}
      />
    ) : (
      <Menu.LinkItem className={optionStyles} closeOnClick href={option.href} key={option.label}>
        {option.icon}
        {option.label}
      </Menu.LinkItem>
    ),
  );
}

export function OptionsMenu({
  align = "end",
  "aria-label": ariaLabel,
  className,
  focusAfterPick,
  groups = [],
  isOpen: isHeldOpen,
  onOpenChange,
  options = [],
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
          align={align}
          className="z-200 outline-none"
          collisionPadding={SCREEN_EDGE_GAP}
          sideOffset={sideOffset}
        >
          <Menu.Popup
            className={cn(listPopupStyles, "min-w-46", className)}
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
