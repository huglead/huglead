import { cn } from "@huglead/ui";

export const stepHeadingId = "onboarding-step-heading";

export const stepPageClassName = cn(
  "flex w-full flex-1 flex-col items-center px-4 pt-3.5 sm:px-8 sm:pt-[clamp(1.75rem,8dvh,7rem)]",
  "pb-[calc(3rem+var(--consent-height,0px))] sm:pb-[calc(5rem+var(--consent-height,0px))]",
);

export const stepColumnClassName = cn("flex w-full max-w-130 min-w-0 flex-col items-center");

export const stepProgressClassName = cn("mb-6 h-1.5 w-full sm:mb-8 sm:max-w-80");

export const stepCardClassName = cn(
  "w-full rounded-feature bg-bg p-4.5 shadow-panel sm:p-7 sm:shadow-popover",
);
