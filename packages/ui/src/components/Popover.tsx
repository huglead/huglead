"use client";

import { Popover as BasePopover } from "@base-ui/react/popover";
import { type ReactElement, type ReactNode, type RefObject, useEffect } from "react";
import { registerOverlay } from "../overlay-stack.js";
import { cn } from "../utils.js";
import { popupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

export interface PopoverProps {
  align?: "center" | "end" | "start";
  "aria-label": string;
  children: ReactNode;
  className?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  onOpenChange?: (isOpen: boolean) => void;
  open?: boolean;
  sideOffset?: number;
  trigger: ReactElement;
}

function PopoverLayer() {
  useEffect(() => registerOverlay(Symbol("popover"), "popover"), []);

  return null;
}

export function Popover({
  align = "end",
  "aria-label": ariaLabel,
  children,
  className,
  initialFocus,
  onOpenChange,
  open,
  sideOffset = 8,
  trigger,
}: Readonly<PopoverProps>) {
  return (
    <BasePopover.Root onOpenChange={onOpenChange} open={open}>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          align={align}
          className="z-200 max-w-(--available-width)"
          collisionPadding={SCREEN_EDGE_GAP}
          sideOffset={sideOffset}
        >
          <BasePopover.Popup
            aria-label={ariaLabel}
            className={cn(popupStyles, "p-4", className)}
            initialFocus={initialFocus}
          >
            <PopoverLayer />
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
