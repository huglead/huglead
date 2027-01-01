import { cn } from "@huglead/ui";
import type { ReactNode } from "react";
import type { HistoryLook } from "./history-looks";

interface HistoryRowProps {
  children?: ReactNode;
  end: ReactNode;
  isLast: boolean;
  look: HistoryLook;
  title: ReactNode;
}

const LINE = cn(
  "before:absolute before:top-7 before:bottom-0 before:left-[13.25px] before:w-[1.5px]",
  "before:bg-border-strong",
);

/** One thing that happened, tied by a line to what came after it. */
export function HistoryRow({
  children,
  end,
  isLast,
  look: { Icon, tone },
  title,
}: Readonly<HistoryRowProps>) {
  return (
    <li className={cn("relative flex gap-3 pb-4 last:pb-0", isLast ? "" : LINE)}>
      <span
        className={cn("relative z-1 grid size-7 shrink-0 place-items-center rounded-full", tone)}
      >
        <Icon aria-hidden="true" className="size-3.75" />
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex items-start justify-between gap-3 text-sm/5">
          <div className="min-w-0 font-medium">{title}</div>
          <span className="shrink-0 text-dense/5 text-fg-muted">{end}</span>
        </div>
        {children}
      </div>
    </li>
  );
}
