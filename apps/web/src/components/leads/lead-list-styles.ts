import { cn } from "@huglead/ui";

export const LEAD_PANEL_CLASS = cn("@container overflow-clip rounded-panel bg-bg shadow-panel");

export const LEAD_TABS_CLASS = cn("pr-8 pl-4 md:pl-5");

export const LEAD_TAB_CLASS = cn(
  "scroll-mr-8 scroll-ml-4 outline-none md:scroll-ml-5",
  "before:pointer-events-none before:absolute before:-inset-x-1.5 before:inset-y-1.5",
  "before:rounded-control-sm before:outline-accent focus-visible:before:outline-2",
);

export const LEAD_SORT_CLASS = cn(
  "relative mb-px flex shrink-0 items-center border-b border-border bg-bg pr-2.5 pl-1 md:pr-3.5",
  "before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-6",
  "before:bg-linear-to-l before:from-bg before:to-transparent",
);

export const LEAD_GRID_CLASS = cn(
  "md:grid md:gap-x-3 @4xl:gap-x-4",
  "md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_4.25rem_6rem_5rem]",
  "@4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.75fr)_minmax(0,1.25fr)_4.25rem_6rem_5rem]",
  "@lead-line:grid-cols-[minmax(0,1.4fr)_minmax(0,0.7fr)_minmax(0,1.9fr)_4.25rem_6rem_5rem]",
  "@7xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.65fr)_minmax(0,2.15fr)_4.25rem_6rem_5rem]",
);

const LEAD_SUBGRID_CLASS = cn("md:col-span-full md:grid md:grid-cols-subgrid");

export const LEAD_LIST_CLASS = LEAD_SUBGRID_CLASS;

export const LEAD_HEAD_CLASS = cn(
  "h-10 items-center border-b border-border bg-bg-elevated px-5 text-label/5 font-medium",
  "text-fg-muted max-md:hidden",
  LEAD_SUBGRID_CLASS,
);

export const LEAD_WIDE_CLASS = cn("md:@max-4xl:hidden");

export const LEAD_NARROW_CLASS = cn("hidden md:@max-4xl:block");

export const LEAD_MISSING_CLASS = cn("truncate text-chip text-fg-subtle");

export const LEAD_ROW_CLASS = cn(
  "relative grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3.5",
  "border-t border-border first:border-t-0 md:px-5 md:py-2.5 @4xl:gap-x-4",
  LEAD_SUBGRID_CLASS,
);

export const LEAD_CONTACT_CLASS = cn("flex min-w-0 items-center gap-3 max-md:col-span-full");

export const LEAD_COMPANY_CLASS = cn(
  "flex min-w-0 items-center gap-2 text-sm/5 text-fg-soft",
  "max-md:order-1 max-md:col-span-full max-md:mt-1.5 max-md:pl-12",
  LEAD_WIDE_CLASS,
);

export const LEAD_SIGNAL_CLASS = cn(
  "grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-sm/5",
  "@lead-line:flex @lead-line:items-center @lead-line:gap-x-1",
  "max-md:order-2 max-md:col-span-full max-md:mt-2 max-md:pl-12",
);

export const LEAD_SIGNAL_KIND_CLASS = cn("flex min-w-0 items-center gap-2 @lead-line:shrink-0");

export const LEAD_CAMPAIGN_CLASS = cn(
  "max-w-[min(100%,10rem)] justify-self-start @lead-line:order-last @lead-line:ml-1",
);

export const LEAD_SIGNAL_WHY_CLASS = cn("col-span-full flex min-w-0 items-center gap-2");

export const LEAD_SCORE_CLASS = cn(
  "flex items-center gap-1.5 text-dense/4.75 text-fg-muted max-md:order-3 max-md:mt-2.5",
  "max-md:pl-12",
);

export const LEAD_STATUS_CLASS = cn("flex max-md:order-4 max-md:mt-2.5");

export const LEAD_ACTION_CLASS = cn("-mr-3 flex justify-end max-md:order-5 max-md:mt-2.5");

export const LEAD_ANSWER_CLASS = cn("relative z-10 col-span-full mt-2.5 max-md:order-6 md:pl-12");
