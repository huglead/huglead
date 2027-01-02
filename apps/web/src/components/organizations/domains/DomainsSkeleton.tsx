import { SectionPanel } from "../../account/SectionPanel";

export function DomainsSkeleton() {
  return (
    <div aria-hidden="true">
      <SectionPanel>
        <div className="flex flex-col items-center px-6 py-12">
          <span className="skeleton mb-4.5 size-14 rounded-dialog" />
          <span className="flex h-5.75 items-center">
            <span className="skeleton h-4 w-36 rounded-chip" />
          </span>
          <span className="mt-1.5 flex h-5.25 items-center">
            <span className="skeleton h-3.5 w-64 rounded-chip" />
          </span>
          <span className="skeleton mt-5 h-9 w-28 rounded-control" />
        </div>
      </SectionPanel>
    </div>
  );
}
