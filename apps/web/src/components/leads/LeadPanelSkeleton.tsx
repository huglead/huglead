import { cn } from "@huglead/ui";
import { LeadPanelSection } from "./LeadPanelSection";

const BAR = cn("skeleton h-3.5 rounded-chip");

/** The panel's own order: the note, the message, the signals and the company. */
export function LeadPanelSkeleton() {
  return (
    <div aria-hidden="true">
      <span className="skeleton mx-4 block h-20 rounded-card sm:mx-5" />
      <LeadPanelSection>
        <span className={cn(BAR, "block w-40")} />
        <span className="skeleton mt-3 block h-36 rounded-card" />
        <span className="skeleton mt-3 block h-9 w-24 rounded-control" />
      </LeadPanelSection>
      <LeadPanelSection>
        <span className={cn(BAR, "block w-20")} />
        <span className={cn(BAR, "mt-5 mb-3 block")} />
      </LeadPanelSection>
      <LeadPanelSection>
        <span className="flex items-center gap-2.5">
          <span className="skeleton size-6 rounded-[28%]" />
          <span className={cn(BAR, "w-32")} />
        </span>
        <span className={cn(BAR, "mt-3 block w-3/4")} />
      </LeadPanelSection>
    </div>
  );
}
