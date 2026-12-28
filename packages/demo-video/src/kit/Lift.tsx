import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { lerp } from "./math/motion";

interface LiftProps {
  children: ReactNode;
  className?: string;
  glow?: number;
  height?: number;
}

export function Lift({ children, className, glow = 0, height = 0.4 }: Readonly<LiftProps>) {
  const shadows = [
    "0 0 0 1px rgb(28 60 122 / 0.08)",
    `0 ${lerp(1, 6, height)}px ${lerp(2, 12, height)}px rgb(28 60 122 / 0.06)`,
    `0 ${lerp(8, 56, height)}px ${lerp(24, 96, height)}px ${lerp(-12, -24, height)}px rgb(12 34 78 / ${lerp(0.18, 0.42, height)})`,
    ...(glow > 0 ? [`0 0 ${48 * glow}px rgb(22 86 240 / ${0.5 * glow})`] : []),
  ];

  return (
    <div className={cn("rounded-panel bg-bg", className)} style={{ boxShadow: shadows.join(", ") }}>
      {children}
    </div>
  );
}
