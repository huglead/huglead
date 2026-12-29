export function ConnectedAppsSkeleton() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3 sm:gap-3.25">
      <span className="skeleton size-9.5 shrink-0 rounded-note" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 items-center">
          <span className="skeleton h-3.5 w-24 max-w-full rounded-chip" />
        </span>
        <span className="flex h-5 items-center">
          <span className="skeleton h-3 w-32 max-w-full rounded-chip" />
        </span>
      </div>
      <span className="skeleton h-8 w-24 shrink-0 rounded-control-sm" />
    </div>
  );
}
