import { cn } from "@huglead/ui";

export const POST_HEIGHT = cn("lg:h-[min(41rem,calc(100dvh-3rem))]");

export const POST_SHEET_CLASS = cn(
  "flex shrink-0 grow flex-col",
  "lg:grid lg:min-h-0 lg:shrink lg:grid-cols-[minmax(0,3fr)_minmax(0,5fr)]",
  "lg:grid-rows-[minmax(0,1fr)]",
);

export const POST_STORY_SIDE_CLASS = cn(
  "max-lg:contents lg:scrollbar-subtle lg:overflow-y-auto lg:border-r lg:border-border",
  "lg:bg-bg-elevated",
);

export const POST_SIDE_CLASS = cn("max-lg:contents lg:flex lg:min-h-0 lg:min-w-0 lg:flex-col");

export const POST_BAR_CLASS = cn(
  "flex h-15 shrink-0 items-center gap-2 bg-bg-dialog pr-2.5 pl-1.75",
  "max-lg:sticky max-lg:top-0 max-lg:z-2 max-lg:order-1 max-lg:border-b max-lg:border-border",
  "lg:h-18 lg:pr-4 lg:pl-5.75",
);

export const POST_BODY_CLASS = cn(
  "flex min-w-0 flex-col p-4 max-lg:order-3 max-lg:shrink-0",
  "lg:min-h-0 lg:scrollbar-subtle lg:flex-1 lg:overflow-y-auto lg:px-7 lg:pt-1 lg:pb-6",
);

export const POST_FOOT_CLASS = cn(
  "flex min-h-17 shrink-0 items-center gap-3 border-t border-border bg-bg-dialog px-4 pt-3.5",
  "pb-[calc(env(safe-area-inset-bottom)+0.875rem)]",
  "max-lg:sticky max-lg:bottom-0 max-lg:z-2 max-lg:order-5 max-lg:mt-auto lg:px-7",
);

export const FOOT_BUTTONS_CLASS = cn("inline-flex shrink-0 max-sm:basis-full");

export const FOOT_MAIN_CLASS = cn("rounded-r-none max-sm:h-11 max-sm:flex-1");
