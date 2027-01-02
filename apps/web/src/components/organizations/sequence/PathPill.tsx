import { CheckIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import type { PlacedPill } from "../../../lib/sequence-layout";
import { PeopleNumber } from "./PeopleNumber";
import { veilClass } from "./veil";

const PATHS = {
  no: { color: cn("bg-danger-tint text-danger-ink ring-danger/26"), Icon: XMarkIcon },
  yes: { color: cn("bg-success-tint text-success-ink ring-success/30"), Icon: CheckIcon },
};

interface PathPillProps {
  count?: number | null;
  isDim?: boolean;
  pill: PlacedPill;
}

export function PathPill({
  count = null,
  isDim = false,
  pill: { path, text, x, y },
}: Readonly<PathPillProps>) {
  const { color, Icon } = PATHS[path];

  return (
    <span
      className={cn(
        "absolute top-0 left-0 inline-flex h-6.5 items-center gap-1.25 rounded-full pr-2.5 pl-2",
        "canvas-glide",
        "text-sm/4.5 font-medium whitespace-nowrap ring",
        color,
        veilClass(isDim),
      )}
      style={{ translate: `calc(${x}px - 50%) ${y}px` }}
    >
      <Icon className="size-3.25 shrink-0" strokeWidth={2.4} />
      {count === null ? (
        text
      ) : (
        <>
          <PeopleNumber count={count} />
          {text.toLowerCase()}
        </>
      )}
    </span>
  );
}
