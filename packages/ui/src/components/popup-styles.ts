import { cn } from "../utils.js";

export const popupStyles = cn(
  "rounded-menu bg-bg-popover shadow-popover outline-none",
  "origin-(--transform-origin) transition-[opacity,scale,translate] duration-160 ease-quick",
  "data-starting-style:scale-97 data-starting-style:opacity-0",
  "data-[side=bottom]:data-starting-style:-translate-y-1",
  "data-[side=top]:data-starting-style:translate-y-1",
  "data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-110",
);

export const listPopupStyles = cn(
  "z-200 flex max-h-72 min-w-(--anchor-width) flex-col gap-px overflow-y-auto p-1.5",
  popupStyles,
);

export const listOptionStyles = cn(
  "flex min-h-9 shrink-0 cursor-default items-center gap-2.5 rounded-control-sm px-2.5 py-2",
  "text-sm/5 text-fg outline-none select-none pointer-coarse:min-h-11",
  "transition-colors duration-150 ease-quick",
  "data-disabled:pointer-events-none data-disabled:text-fg-faint",
  "data-highlighted:bg-bg-popover-hover",
);
