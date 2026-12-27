import { cn } from "@huglead/ui";
import { AccountSection } from "../../account/AccountSection";
import { SectionPanel } from "../../account/SectionPanel";

const ROW_COUNT = 3;
const BAR = cn("skeleton h-3 max-w-full rounded-chip");

export function CompetitorsSkeleton() {
  return (
    <SectionPanel>
      <AccountSection title="Who to watch">
        <div aria-hidden="true" className="flex flex-col gap-2">
          <ul className="flex flex-col divide-y divide-border">
            {Array.from({ length: ROW_COUNT }, (_, index) => (
              <li className="flex min-h-16 items-center gap-3 py-2.5 max-sm:min-h-19" key={index}>
                <span className="skeleton size-9 shrink-0 rounded-[28%]" />
                <span className="flex min-w-0 flex-1 flex-col gap-2.5">
                  <span className={cn(BAR, "w-28")} />
                  <span className={cn(BAR, "w-64")} />
                </span>
                <span className="flex shrink-0 gap-5 px-2.5 max-sm:self-start max-sm:pt-2.5">
                  <span className="skeleton size-4 rounded-chip" />
                  <span className="skeleton size-4 rounded-chip" />
                </span>
              </li>
            ))}
          </ul>
          <span className="skeleton h-9 w-39 rounded-control" />
        </div>
      </AccountSection>
    </SectionPanel>
  );
}
