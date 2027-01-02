const ROW_COUNT = 3;

export function DomainChoicesSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2">
      {Array.from({ length: ROW_COUNT }, (_, index) => (
        <span className="skeleton h-11.5 rounded-control" key={index} />
      ))}
    </div>
  );
}
