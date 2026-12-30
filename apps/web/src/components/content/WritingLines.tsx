import { cn } from "@huglead/ui";

const LINES = [cn("w-[94%]"), cn("w-[72%]"), null, cn("w-[86%]"), null, cn("w-[58%]")];

export function WritingLines() {
  return (
    <div
      aria-hidden="true"
      className="flex min-h-60 flex-1 flex-col rounded-control px-3.5 pt-3 pb-5 ring ring-border lg:px-5 lg:pt-4"
    >
      {LINES.map((width, index) => (
        <span
          className={cn(
            "mt-3.5 h-3 shrink-0 rounded-chip first:mt-1.75 lg:mt-4 lg:h-3.5 lg:first:mt-2",
            width === null ? "" : cn("skeleton", width),
          )}
          key={index}
        />
      ))}
    </div>
  );
}
