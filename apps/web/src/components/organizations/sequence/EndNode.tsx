import { FlagIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import { END_HEIGHT, END_WIDTH } from "../../../lib/sequence-layout";
import { PeopleNumber } from "./PeopleNumber";

interface EndNodeProps {
  count: number;
  x: number;
  y: number;
}

export function EndNode({ count, x, y }: Readonly<EndNodeProps>) {
  return (
    <span
      className={cn(
        "absolute top-0 left-0 inline-flex items-center justify-center gap-1.25 rounded-full",
        "bg-bg-control text-sm/5 font-medium text-fg-muted ring ring-border-strong canvas-glide",
      )}
      style={{ height: END_HEIGHT, translate: `${x - END_WIDTH / 2}px ${y}px`, width: END_WIDTH }}
    >
      <FlagIcon className="size-3.5 shrink-0" />
      <PeopleNumber className="text-fg" count={count} />
      finished
    </span>
  );
}
