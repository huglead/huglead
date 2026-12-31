import { ClockIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import { CARD_WIDTH } from "../../../lib/sequence-layout";

interface SequenceCardProps {
  height: number;
  icon: ReactNode;
  iconClassName: string;
  name: string;
  timing: string | null;
  x: number;
  y: number;
}

export function SequenceCard({
  height,
  icon,
  iconClassName,
  name,
  timing,
  x,
  y,
}: Readonly<SequenceCardProps>) {
  return (
    <div
      className="absolute top-0 left-0 flex flex-col rounded-card bg-bg-control shadow-step"
      style={{ height, translate: `${x - CARD_WIDTH / 2}px ${y}px`, width: CARD_WIDTH }}
    >
      {timing === null ? null : (
        <div
          className={cn(
            "flex h-7 shrink-0 items-center gap-1.25 rounded-t-card border-b border-border",
            "bg-bg-elevated px-2.75 text-dense/4.5 font-medium whitespace-nowrap text-fg tabular-nums",
          )}
        >
          <ClockIcon className="size-3.5 shrink-0 text-fg-muted" />
          {timing}
        </div>
      )}
      <div className="flex min-h-0 flex-1 items-center gap-2.75 pr-3 pl-2">
        <span
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-control-sm [&>svg]:size-4.75",
            iconClassName,
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate text-card/5 font-semibold tracking-snug">
          {name}
        </span>
      </div>
    </div>
  );
}
