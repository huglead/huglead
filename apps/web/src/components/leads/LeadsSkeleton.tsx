import { cn } from "@huglead/ui";
import {
  LEAD_ACTION_CLASS,
  LEAD_COMPANY_CLASS,
  LEAD_CONTACT_CLASS,
  LEAD_PANEL_CLASS,
  LEAD_ROW_CLASS,
  LEAD_SCORE_CLASS,
  LEAD_SIGNAL_CLASS,
  LEAD_SIGNAL_KIND_CLASS,
  LEAD_SIGNAL_WHY_CLASS,
  LEAD_STATUS_CLASS,
} from "./lead-list-styles";
import { LeadListPanel } from "./LeadListPanel";

const ROW_COUNT = 6;
const BAR = cn("skeleton h-3.5 max-w-full rounded-chip");

export function LeadsSkeleton() {
  return (
    <div aria-hidden="true" className={LEAD_PANEL_CLASS}>
      <div className="flex h-10.5 items-center gap-6 border-b border-border px-4 md:px-5">
        <span className={cn(BAR, "w-10")} />
        <span className={cn(BAR, "w-20")} />
        <span className={cn(BAR, "w-16")} />
      </div>
      <LeadListPanel>
        {Array.from({ length: ROW_COUNT }, (_, index) => (
          <div className={LEAD_ROW_CLASS} key={index}>
            <div className={LEAD_CONTACT_CLASS}>
              <span className="skeleton size-9 shrink-0 rounded-full" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex h-5 items-center">
                  <span className={cn(BAR, "w-44")} />
                </span>
                <span className="flex h-4.75 items-center">
                  <span className={cn(BAR, "h-3 w-32")} />
                </span>
              </div>
            </div>
            <div className={LEAD_COMPANY_CLASS}>
              <span className="skeleton size-5 shrink-0 rounded-[28%]" />
              <span className={cn(BAR, "w-20")} />
            </div>
            <div className={LEAD_SIGNAL_CLASS}>
              <span className={cn(LEAD_SIGNAL_KIND_CLASS, "h-5")}>
                <span className="skeleton size-4 shrink-0 rounded-chip" />
                <span className={cn(BAR, "w-20")} />
              </span>
              <span className={cn(LEAD_SIGNAL_WHY_CLASS, "h-5")}>
                <span className={cn(BAR, "h-3 w-48")} />
              </span>
            </div>
            <div className={LEAD_SCORE_CLASS}>
              <span className={cn(BAR, "h-4 w-25 md:w-12")} />
            </div>
            <div className={LEAD_STATUS_CLASS}>
              <span className="skeleton h-6 w-15 rounded-chip" />
            </div>
            <div className={LEAD_ACTION_CLASS}>
              <span className="flex h-8 w-22.5 items-center justify-center">
                <span className={cn(BAR, "w-14")} />
              </span>
            </div>
          </div>
        ))}
      </LeadListPanel>
    </div>
  );
}
