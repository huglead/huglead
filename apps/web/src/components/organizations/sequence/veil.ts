import { cn } from "@huglead/ui";

const VEIL = cn(
  "after:pointer-events-none after:absolute after:-inset-0.5 after:rounded-[inherit]",
  "after:bg-canvas after:transition-opacity after:duration-200",
);

export function veilClass(isDim: boolean): string {
  return cn(VEIL, isDim ? "after:opacity-62" : "after:opacity-0");
}
