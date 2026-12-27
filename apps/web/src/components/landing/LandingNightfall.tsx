import { cn } from "@huglead/ui";
import type { ReactNode } from "react";

interface LandingNightfallProps {
  children: ReactNode;
  className: string;
}

const layerClassName = cn("pointer-events-none absolute inset-0");

/**
 * Darkens a photo in the dark theme. `className` sets the background that shows until the photo
 * loads: the first layer brightens it by as much as the last one darkens it, so it keeps its color.
 */
export function LandingNightfall({ children, className }: Readonly<LandingNightfallProps>) {
  return (
    <div aria-hidden="true" className={cn("absolute inset-0 isolate", className)}>
      <span className={cn(layerClassName, "bg-landing-nightfall-inverse mix-blend-color-dodge")} />
      {children}
      <span className={cn(layerClassName, "bg-landing-nightfall mix-blend-multiply")} />
    </div>
  );
}
