import { cn } from "@huglead/ui";

type LoadingRingSize = "around-logo" | "md" | "sm" | "xs";

const sizeStyles: Readonly<Record<LoadingRingSize, string>> = {
  "around-logo": cn("size-8 border-2"),
  md: cn("size-7.5 border-4"),
  sm: cn("size-5 border-[2.5px]"),
  xs: cn("size-3.5 border-2"),
};

interface LoadingRingProps {
  size?: LoadingRingSize;
}

export function LoadingRing({ size = "md" }: Readonly<LoadingRingProps>) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "shrink-0 animate-spinner rounded-full border-accent/22 border-t-accent",
        sizeStyles[size],
      )}
    />
  );
}
