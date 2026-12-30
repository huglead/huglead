import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { cn, Heading } from "@huglead/ui";
import { useId } from "react";
import { DraftCard } from "./DraftCard";

const GRID_CLASS = cn("mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3");

interface DraftsProps {
  drafts: readonly ContentPostSummaryDto[];
  onOpen: (postId: string) => void;
}

interface DraftsSkeletonProps {
  count: number;
}

const MOST_SKELETONS = 6;

export function Drafts({ drafts, onOpen }: Readonly<DraftsProps>) {
  const titleId = useId();

  return (
    <section aria-labelledby={titleId} className="lg:pt-1.5">
      <Heading className="text-title" id={titleId} level={2}>
        Drafts <span className="ml-0.5 font-medium text-fg-soft">{drafts.length}</span>
      </Heading>
      <ul className={GRID_CLASS}>
        {drafts.map((post) => (
          <DraftCard key={post.id} onOpen={onOpen} post={post} />
        ))}
      </ul>
    </section>
  );
}

export function DraftsSkeleton({ count }: Readonly<DraftsSkeletonProps>) {
  return (
    <div aria-hidden="true" className="lg:pt-1.5">
      <span className="skeleton block h-5 w-20 rounded-chip" />
      <div className={GRID_CLASS}>
        {Array.from({ length: Math.min(count, MOST_SKELETONS) }, (_, index) => (
          <div
            className="flex items-stretch gap-3.5 rounded-panel bg-bg p-2.5 pr-4 shadow-panel"
            key={index}
          >
            <span className="skeleton h-19 w-21 shrink-0 rounded-control-sm" />
            <span className="flex flex-1 flex-col gap-2 py-1.5">
              <span className="skeleton h-3.5 rounded-chip" />
              <span className="skeleton h-3.5 w-3/5 rounded-chip" />
              <span className="skeleton mt-auto h-3 w-24 rounded-chip" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
