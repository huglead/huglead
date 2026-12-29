import { cn } from "@huglead/ui";
import { SectionPanel } from "../../account/SectionPanel";

const ROW_COUNT = 2;

export function SendingAccountsSkeleton() {
  return (
    <div aria-hidden="true">
      <SectionPanel>
        <div
          className={cn(
            "grid gap-x-10 gap-y-3.5 p-4.5 sm:gap-y-4.5 sm:px-7 sm:py-6.5",
            "@min-[54rem]:grid-cols-[18.75rem_minmax(0,1fr)]",
          )}
        >
          <span className="flex h-5.5 items-center">
            <span className="skeleton h-3.5 w-36 rounded-chip" />
          </span>
          <div className="flex max-w-140 flex-col gap-4.5">
            {Array.from({ length: ROW_COUNT }, (_, index) => (
              <div className="flex items-center gap-3 sm:gap-3.25" key={index}>
                <span className="skeleton size-9.5 shrink-0 rounded-note" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex h-5 items-center">
                    <span className="skeleton h-3.5 w-20 rounded-chip" />
                  </span>
                  <span className="flex h-5 items-center">
                    <span className="skeleton h-3 w-28 rounded-chip" />
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </SectionPanel>
    </div>
  );
}
