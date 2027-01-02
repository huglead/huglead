import { cn } from "@huglead/ui";

export const CAMPAIGN_TABLE_CLASS = cn(
  "rounded-panel bg-bg shadow-panel has-aria-expanded:[&_a]:pointer-events-none",
);

export const CAMPAIGN_COLUMNS_CLASS = cn(
  "px-5 md:grid md:items-center md:gap-x-4",
  "md:grid-cols-[minmax(0,1fr)_6rem_3.5rem_5rem_5.5rem_5.5rem_1.25rem]",
  "xl:grid-cols-[minmax(0,1fr)_7.5rem_5rem_6.5rem_7rem_7rem_1.25rem]",
);

export const CAMPAIGN_CELLS_CLASS = cn(
  "max-md:mt-2 max-md:flex max-md:flex-wrap max-md:gap-x-4 max-md:gap-y-1 md:contents",
);

export function campaignTableRowClass(canManage: boolean): string {
  return cn(
    CAMPAIGN_COLUMNS_CLASS,
    "relative border-t border-border py-3 first:border-t-0",
    canManage ? "max-md:[--row-actions:--spacing(9.5)]" : "max-md:[--row-actions:0px]",
  );
}

export const CAMPAIGN_STATUS_CLASS = cn(
  "flex max-md:absolute max-md:top-2.75 max-md:right-[calc(--spacing(5)+var(--row-actions))]",
);

export const CAMPAIGN_HEADING_CLASS = cn(
  "min-w-0 max-md:pr-[calc(--spacing(24)+var(--row-actions))]",
);
