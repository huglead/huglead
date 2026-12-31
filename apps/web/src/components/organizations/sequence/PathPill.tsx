import { CheckIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { cn } from "@huglead/ui";
import type { PlacedPill } from "../../../lib/sequence-layout";

const PATHS = {
  no: { color: cn("bg-danger-tint text-danger-ink ring-danger/26"), Icon: XMarkIcon },
  yes: { color: cn("bg-success-tint text-success-ink ring-success/30"), Icon: CheckIcon },
};

export function PathPill({ path, text, x, y }: Readonly<PlacedPill>) {
  const { color, Icon } = PATHS[path];

  return (
    <span
      className={cn(
        "absolute top-0 left-0 inline-flex h-6.5 items-center gap-1.25 rounded-full pr-2.5 pl-2",
        "canvas-glide",
        "text-sm/4.5 font-medium whitespace-nowrap ring",
        color,
      )}
      style={{ translate: `calc(${x}px - 50%) ${y}px` }}
    >
      <Icon className="size-3.25 shrink-0" strokeWidth={2.4} />
      {text}
    </span>
  );
}
