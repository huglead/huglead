import { CheckIcon } from "@heroicons/react/24/outline";
import { cn } from "../utils.js";

export interface DoubleCheckIconProps {
  className?: string;
}

export function DoubleCheckIcon({ className }: Readonly<DoubleCheckIconProps>) {
  return (
    <span aria-hidden="true" className={cn("relative inline-block h-4 w-5 shrink-0", className)}>
      <CheckIcon className="absolute top-0 left-0 size-4" data-slot={undefined} />
      <CheckIcon className="absolute top-0 right-0 size-4" data-slot={undefined} />
    </span>
  );
}
