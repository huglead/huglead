import type { SignalSource } from "@huglead/shared/dtos";
import { cn } from "@huglead/ui";
import { signalSourceIcons } from "./signal-source-icons";

type SourceLogoSize = "md" | "sm";

interface SourceLogoProps {
  size: SourceLogoSize;
  source: SignalSource;
}

const EVEN_SIZES: Record<SourceLogoSize, Record<SignalSource, string>> = {
  md: {
    linkedin: cn("size-4"),
    reddit: cn("size-4"),
    web: cn("size-4.5"),
    x: cn("size-3.5"),
  },
  sm: {
    linkedin: cn("size-3.5"),
    reddit: cn("size-3.5"),
    web: cn("size-4"),
    x: cn("size-3"),
  },
};

export function SourceLogo({ size, source }: Readonly<SourceLogoProps>) {
  const Icon = signalSourceIcons[source];

  return (
    <span className={cn("grid shrink-0 place-items-center", size === "md" ? "size-4.5" : "")}>
      <Icon className={EVEN_SIZES[size][source]} />
    </span>
  );
}
