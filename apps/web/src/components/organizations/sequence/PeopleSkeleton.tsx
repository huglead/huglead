import { cn } from "@huglead/ui";

const BAR = cn("skeleton block rounded-chip");
const WIDTHS = [cn("w-30"), cn("w-24"), cn("w-34")];

/** Three rows, of people or of what happened. */
export function PeopleSkeleton() {
  return (
    <div aria-hidden="true">
      {WIDTHS.map((width) => (
        <div className="flex items-center gap-3 py-2" key={width}>
          <span className="skeleton size-9 shrink-0 rounded-full" />
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <span className={cn(BAR, "h-3.5", width)} />
            <span className={cn(BAR, "h-3 w-20")} />
          </span>
          <span className={cn(BAR, "h-3 w-14")} />
        </div>
      ))}
    </div>
  );
}
