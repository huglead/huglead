import { cn } from "@huglead/ui";

const CARD = cn("skeleton w-62 shrink-0 rounded-card");

export function SequenceSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 flex flex-col items-center gap-13 overflow-clip canvas-dots pt-7"
    >
      <span className={cn(CARD, "h-11.5")} />
      <span className={cn(CARD, "h-18.5")} />
      <span className={cn(CARD, "h-18.5")} />
    </div>
  );
}
