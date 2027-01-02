import type { ReactNode } from "react";

interface FactRowProps {
  children: ReactNode;
  name: string;
}

export function FactRow({ children, name }: Readonly<FactRowProps>) {
  return (
    <div className="flex gap-4 text-sm/5 max-sm:flex-col max-sm:gap-0.5 sm:items-baseline">
      <dt className="w-30 shrink-0 text-fg-muted">{name}</dt>
      <dd className="min-w-0 flex-1 font-medium wrap-anywhere">{children}</dd>
    </div>
  );
}
