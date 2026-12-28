import { cn, Wordmark } from "@huglead/ui";
import { BetaTag } from "./beta/BetaTag";

interface LogoLockupProps {
  className?: string;
}

export function LogoLockup({ className }: Readonly<LogoLockupProps>) {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-2">
      <Wordmark className={cn("text-fg", className)} />
      <BetaTag />
    </span>
  );
}
