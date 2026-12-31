import { cn, Wordmark } from "@huglead/ui";
import { BetaTag } from "./beta/BetaTag";

interface LogoLockupProps {
  onScene?: boolean;
}

export function LogoLockup({ onScene = false }: Readonly<LogoLockupProps>) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 items-center gap-2", onScene ? null : "text-fg")}
    >
      <Wordmark />
      <BetaTag
        className={cn(onScene ? null : "max-[22.5rem]:hidden")}
        color={onScene ? "scene" : "sky"}
      />
    </span>
  );
}
