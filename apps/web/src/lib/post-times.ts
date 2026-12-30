import type { ContentPostSummaryDto } from "@huglead/shared/dtos";
import { canPostAt } from "@huglead/shared/utils";
import { calendarOf } from "./content-calendar";

const SUGGESTED_HOUR = 10;
const MINUTES_AN_HOUR = 60;
const FIRST_SLOT = 6 * MINUTES_AN_HOUR;
const LAST_SLOT = 22 * MINUTES_AN_HOUR;
const MINUTES_A_SLOT = 30;

const SLOTS: readonly number[] = Array.from(
  { length: (LAST_SLOT - FIRST_SLOT) / MINUTES_A_SLOT + 1 },
  (_, index) => FIRST_SLOT + index * MINUTES_A_SLOT,
);

type DatedPost = Pick<ContentPostSummaryDto, "id" | "scheduledAt" | "status">;

export function dayKey(date: Date): string {
  return date.toDateString();
}

export function busyDays(posts: readonly DatedPost[], exceptPostId?: string): ReadonlySet<string> {
  return new Set(
    calendarOf(posts)
      .filter(({ id }) => id !== exceptPostId)
      .map(({ scheduledAt }) => dayKey(new Date(scheduledAt))),
  );
}

export function nextFreeTime(now: Date, posts: readonly DatedPost[] = []): Date {
  const busy = busyDays(posts);
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, SUGGESTED_HOUR);

  while (busy.has(dayKey(day))) {
    day.setDate(day.getDate() + 1);
  }

  return day;
}

interface ShownTimeInput {
  now: Date;
  picked: Date | undefined;
  posts: readonly DatedPost[] | undefined;
}

export function timeOfPost(
  { id, scheduledAt, status }: DatedPost,
  { now, picked, posts = [] }: ShownTimeInput,
): Date {
  const stored = new Date(scheduledAt);

  if (status !== "draft") {
    return stored;
  }

  if (picked !== undefined && canPostAt(picked, now)) {
    return picked;
  }

  return canPostAt(stored, now) && !busyDays(posts, id).has(dayKey(stored))
    ? stored
    : nextFreeTime(now, posts);
}

export function timesOn(day: Date): Date[] {
  const minuteOf = (at: Date) => at.getHours() * MINUTES_AN_HOUR + at.getMinutes();

  return SLOTS.map((minute) => ({
    at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute),
    minute,
  })).flatMap(({ at, minute }) => (minuteOf(at) === minute ? [at] : []));
}

export function isDayOpen(day: Date, now: Date): boolean {
  return timesOn(day).some((at) => canPostAt(at, now));
}

export function onDay(day: Date, at: Date, now: Date): Date {
  const kept = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    at.getHours(),
    at.getMinutes(),
  );

  return [kept, ...timesOn(day)].find((time) => canPostAt(time, now)) ?? kept;
}
