import { UserIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import { PeopleNumber } from "./PeopleNumber";

interface StepCountProps {
  count: number;
}

export function StepCount({ count }: Readonly<StepCountProps>) {
  return (
    <span
      className={cn(
        "absolute bottom-2.5 left-full flex items-center before:w-3.5",
        "before:border-t-[1.5px] before:border-dashed before:border-canvas-line",
      )}
    >
      <span
        className={cn(
          "inline-flex h-6.5 min-w-10.5 items-center gap-1 rounded-full pr-2.25 pl-1.75",
          "text-sm/4.5 font-medium",
          count === 0
            ? "bg-bg-control text-fg-faint inset-ring inset-ring-border-strong"
            : "bg-accent-tint text-accent-ink",
        )}
      >
        <UserIcon className="size-3.5 shrink-0" />
        <PeopleNumber count={count} />
      </span>
    </span>
  );
}
