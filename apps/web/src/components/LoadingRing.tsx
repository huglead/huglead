import { cn } from "@huglead/ui";

type LoadingRingSize = "around-logo" | "md" | "sm" | "xs";

const sizeStyles: Readonly<Record<LoadingRingSize, string>> = {
  "around-logo": cn("size-8 border-2"),
  md: cn("size-7.5 border-4"),
  sm: cn("size-5 border-[2.5px]"),
  xs: cn("size-3.5 border-2"),
};

type LoadingRingTone = "accent" | "current";

const toneStyles: Readonly<Record<LoadingRingTone, string>> = {
  accent: cn("border-accent/22 border-t-accent"),
  current: cn("border-current/30 border-t-current"),
};

interface LoadingRingProps {
  size?: LoadingRingSize;
  tone?: LoadingRingTone;
}

export function LoadingRing({ size = "md", tone = "accent" }: Readonly<LoadingRingProps>) {
  return (
    <span
      aria-hidden="true"
      className={cn("shrink-0 animate-spinner rounded-full", toneStyles[tone], sizeStyles[size])}
    />
  );
}
