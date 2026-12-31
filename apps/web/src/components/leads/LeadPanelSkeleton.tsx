import { cn } from "@huglead/ui";
import { LeadPanelSection } from "./LeadPanelSection";

const BAR = cn("skeleton h-3.5 rounded-chip");

export function LeadPanelSkeleton() {
  return (
    <div aria-hidden="true">
      <span className="skeleton mx-4 block h-20 rounded-card sm:mx-5" />
      <LeadPanelSection className="pt-2.5">
        <span className="mb-4 flex h-10.25 items-center gap-6 border-b border-border">
          <span className={cn(BAR, "w-24")} />
          <span className={cn(BAR, "w-20")} />
        </span>
        <span className="skeleton block h-36 rounded-card" />
        <span className="skeleton mt-3 block h-9 w-24 rounded-control" />
      </LeadPanelSection>
      <LeadPanelSection>
        <span className={cn(BAR, "block w-20")} />
        <span className={cn(BAR, "mt-6.5 mb-4 block")} />
        <span className="skeleton block h-36 rounded-card" />
      </LeadPanelSection>
      <LeadPanelSection>
        <span className="flex items-center gap-2.5">
          <span className="skeleton size-7 rounded-[28%]" />
          <span className={cn(BAR, "w-32")} />
        </span>
        <span className={cn(BAR, "mt-3.5 block w-3/4")} />
      </LeadPanelSection>
    </div>
  );
}
