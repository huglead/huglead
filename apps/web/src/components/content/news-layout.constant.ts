import { cn } from "@huglead/ui";

export const LEAD_CLASS = cn(
  "flex flex-col-reverse gap-5",
  "lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] lg:items-center lg:gap-12",
);

const PHOTO_WHILE_OFF_CLASS = cn(
  "group-data-off/stories:opacity-60 group-data-off/stories:grayscale",
);

export const LEAD_PHOTO_CLASS = cn(
  "aspect-16/10 rounded-panel lg:aspect-video",
  PHOTO_WHILE_OFF_CLASS,
);

export const MORE_STORIES_CLASS = cn("mt-10 border-t border-border-strong pt-8 lg:mt-12");

export const STORY_GRID_CLASS = cn(
  "mt-5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-x-8 gap-y-10",
);

export const STORY_PHOTO_CLASS = cn("aspect-video rounded-card", PHOTO_WHILE_OFF_CLASS);
