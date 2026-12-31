import { cn } from "@huglead/ui";
import { SectionPanel } from "../account/SectionPanel";

interface FreeContentSkeletonProps {
  rowCount: number;
}

export function FreeContentSkeleton({ rowCount }: Readonly<FreeContentSkeletonProps>) {
  return (
    <div aria-hidden="true">
      <SectionPanel>
        <div
          className={cn(
            "grid gap-x-10 gap-y-3.5 p-4.5 sm:gap-y-4.5 sm:px-7 sm:py-6.5",
            "@min-[54rem]:grid-cols-[18.75rem_minmax(0,1fr)]",
          )}
        >
          <div className="flex flex-col gap-2.5">
            <span className="skeleton h-4 w-56 max-w-full rounded-chip" />
            <span className="skeleton h-3.5 w-64 max-w-full rounded-chip" />
          </div>
          <div className="flex flex-col gap-4">
            {Array.from({ length: rowCount }, (_, index) => (
              <div className="flex items-center gap-3 sm:gap-3.25" key={index}>
                <span className="skeleton size-9.5 shrink-0 rounded-note" />
                <span className="skeleton h-3.5 w-20 rounded-chip" />
              </div>
            ))}
            <span className="skeleton h-3.5 w-120 max-w-full rounded-chip" />
          </div>
        </div>
      </SectionPanel>
    </div>
  );
}
