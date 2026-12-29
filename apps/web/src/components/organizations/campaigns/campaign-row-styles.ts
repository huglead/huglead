import { cn } from "@huglead/ui";

export function campaignListClass(hasMenus: boolean): string {
  return cn(
    "rounded-panel bg-bg shadow-panel sm:grid sm:gap-x-4",
    "has-aria-expanded:[&_a]:pointer-events-none",
    hasMenus
      ? "sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
      : "sm:grid-cols-[minmax(0,1fr)_auto_auto]",
  );
}

export const CAMPAIGN_ROW_CLASS = cn(
  "relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 border-t border-border px-3.5",
  "py-3 first:rounded-t-panel first:border-t-0 last:rounded-b-panel",
  "sm:col-span-full sm:grid-cols-subgrid sm:items-center sm:gap-x-4 sm:px-5",
);

export const CAMPAIGN_TEXT_CLASS = cn("flex min-w-0 flex-col gap-0.5");

export const CAMPAIGN_MENU_CLASS = cn(
  "relative z-10 has-aria-expanded:z-20 max-sm:col-start-2 max-sm:row-start-1",
);

export const CAMPAIGN_FACTS_CLASS = cn(
  "flex items-center gap-2.5 max-sm:col-start-1 max-sm:row-start-2 sm:contents",
);
