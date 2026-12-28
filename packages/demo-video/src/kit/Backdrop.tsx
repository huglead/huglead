import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { AbsoluteFill } from "remotion";

type BackdropTone = "paper" | "sky" | "white";

const tones: Record<BackdropTone, string> = {
  paper: cn("bg-bg-page"),
  sky: cn("bg-linear-to-b from-sky-top via-sky-mid to-sky-low"),
  white: cn("bg-bg"),
};

interface BackdropProps {
  children?: ReactNode;
  light?: { x: number; y: number };
  tone?: BackdropTone;
}

export function Backdrop({ children, light, tone = "paper" }: Readonly<BackdropProps>) {
  return (
    <AbsoluteFill className={cn("overflow-clip font-sans text-fg", tones[tone])}>
      {light === undefined ? null : (
        <AbsoluteFill
          style={{
            backgroundImage: `radial-gradient(60% 70% at ${light.x * 100}% ${light.y * 100}%, #ffffff, transparent)`,
          }}
        />
      )}
      {children}
    </AbsoluteFill>
  );
}
