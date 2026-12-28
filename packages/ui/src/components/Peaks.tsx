import { cn } from "../utils.js";

export interface PeaksProps {
  className?: string;
}

export function Peaks({ className }: Readonly<PeaksProps>) {
  return (
    <svg
      aria-hidden="true"
      className={cn("pointer-events-none", className)}
      fill="none"
      viewBox="0 0 460 230"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M-20 250 118 62Q136 38 154 62L292 250Z" fill="#ffffff" opacity={0.14} />
      <path d="M150 250 318 26Q338 0 358 26L526 250Z" fill="#ffffff" opacity={0.2} />
    </svg>
  );
}
