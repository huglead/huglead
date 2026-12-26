"use client";

import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ReactElement, ReactNode } from "react";
import { cn } from "../utils.js";
import { popupStyles } from "./popup-styles.js";

const SCREEN_EDGE_GAP = 16;

export interface PopoverProps {
  align?: "center" | "end" | "start";
  "aria-label": string;
  children: ReactNode;
  className?: string;
  trigger: ReactElement;
}

export function Popover({
  align = "end",
  "aria-label": ariaLabel,
  children,
  className,
  trigger,
}: Readonly<PopoverProps>) {
  return (
    <BasePopover.Root>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          align={align}
          className="z-200 max-w-(--available-width)"
          collisionPadding={SCREEN_EDGE_GAP}
          sideOffset={8}
        >
          <BasePopover.Popup aria-label={ariaLabel} className={cn(popupStyles, "p-4", className)}>
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
