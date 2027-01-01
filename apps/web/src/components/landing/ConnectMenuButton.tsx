"use client";

import { ChevronDownIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import { Button, cn, MenuItem, MenuPanel, Text } from "@huglead/ui";
import { type MouseEvent, type ReactNode, useId } from "react";
import { connectMenuMessages, useConnectMenu } from "../../hooks/useConnectMenu";
import { useIsHydrated } from "../../hooks/useIsHydrated";

interface ConnectMenuRow {
  href: string;
  logo: ReactNode;
  name: string;
}

export type ConnectMenuSurface = "night" | "scene";

interface ConnectMenuButtonProps {
  children: ReactNode;
  className?: string;
  prompt: string;
  rows: readonly ConnectMenuRow[];
  surface: ConnectMenuSurface;
}

function opensNewTab(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

export function ConnectMenuButton({
  children,
  className,
  prompt,
  rows,
  surface,
}: Readonly<ConnectMenuButtonProps>) {
  const isOnScene = surface === "scene";
  const hydrated = useIsHydrated();
  const {
    buttonRef,
    close,
    containerRef,
    copy,
    focusRow,
    handleButtonKeyDown,
    handleMenuKeyDown,
    open,
    outcome,
    panelRef,
    side,
    textRef,
    toggle,
  } = useConnectMenu<HTMLAnchorElement>({ opensUpwards: !isOnScene });
  const menuId = useId();

  const handleButtonClick = (event: MouseEvent) => {
    if (opensNewTab(event)) {
      return;
    }

    event.preventDefault();
    toggle();
  };

  return (
    <div className={cn("relative text-left", className)} ref={containerRef}>
      <Button
        className={cn(
          "group",
          isOnScene ? "" : "w-full gap-3 max-[22.5rem]:gap-2 max-[22.5rem]:px-2 sm:pr-4 sm:pl-3.5",
        )}
        href={routes.connect}
        onClick={handleButtonClick}
        onKeyDown={handleButtonKeyDown}
        ref={buttonRef}
        {...(isOnScene
          ? { size: "marketing-line", variant: "marketing-scene-plain" }
          : { color: "neutral", size: "marketing", variant: "marketing-night" })}
        {...(hydrated
          ? {
              "aria-controls": menuId,
              "aria-expanded": open,
              "aria-haspopup": "menu",
              role: "button",
            }
          : {})}
      >
        {children}
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "transition-transform duration-150 ease-quick group-aria-expanded:rotate-180",
            isOnScene ? "" : "text-landing-fg-muted",
          )}
          strokeWidth={2.2}
        />
      </Button>

      <MenuPanel
        className={cn(
          "w-full sm:w-85",
          isOnScene ? "right-0" : "left-0",
          side === "bottom" ? "top-full mt-2" : "bottom-full mb-2",
        )}
        open={open}
        ref={panelRef}
        side={side}
        variant="marketing"
      >
        <div aria-label="Connect Huglead" id={menuId} onKeyDown={handleMenuKeyDown} role="menu">
          {rows.map(({ href, logo, name }) => (
            <MenuItem
              href={href}
              key={href}
              onClick={close}
              onMouseEnter={focusRow}
              role="menuitem"
              tabIndex={-1}
              variant="marketing"
            >
              {logo}
              <span className="flex-1">{name}</span>
              <span className="text-accent">Connect</span>
            </MenuItem>
          ))}

          <div className="mt-2 border-t border-landing-line pt-2" role="none">
            <MenuItem
              className="min-h-11.75 sm:min-h-10.75"
              onClick={() => void copy(prompt)}
              onMouseEnter={focusRow}
              role="menuitem"
              tabIndex={-1}
              variant="marketing"
            >
              <ClipboardDocumentIcon aria-hidden="true" />
              {outcome === "copied" ? connectMenuMessages.copied : "Copy prompt for another agent"}
            </MenuItem>
          </div>
        </div>

        <div
          aria-hidden={outcome !== "refused"}
          className={cn(outcome === "refused" ? "px-3 pt-1 pb-3" : "sr-only")}
        >
          <Text className="text-label/5 text-landing-fg-muted">{connectMenuMessages.refused}</Text>
          <div
            className={cn(
              "mt-2 max-h-40 overflow-y-auto rounded-landing-control bg-landing-tint px-3 py-2.5",
              "text-label/5 wrap-anywhere whitespace-pre-wrap",
            )}
            ref={textRef}
          >
            {prompt}
          </div>
        </div>
      </MenuPanel>

      <span className="sr-only" role="status">
        {connectMenuMessages[outcome]}
      </span>
    </div>
  );
}
