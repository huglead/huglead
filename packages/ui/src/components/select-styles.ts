import { cn } from "../utils.js";

export type SelectSize = "sm" | "md" | "roomy";

export const selectSizeStyles: Record<SelectSize, string> = {
  md: cn("h-10 rounded-control text-sm max-sm:h-11 max-sm:text-row"),
  roomy: cn("h-10.5 rounded-control text-row max-sm:h-11"),
  sm: cn("h-8.5 rounded-control-sm text-sm"),
};

export const selectBoxStyles = cn(
  "w-full gap-2 bg-bg-control pr-2.5 pl-3 text-fg ring ring-border-strong",
  "hover:ring-control-line disabled:hover:ring-border-strong",
);
