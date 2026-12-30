import type { ContentPostSummaryDto } from "@huglead/shared/dtos";

const DAYS_A_WEEK = 7;

export interface CalendarDay {
  date: Date;
  isInMonth: boolean;
  isPast: boolean;
  isToday: boolean;
  posts: ContentPostSummaryDto[];
}

type CalendarPost = Pick<ContentPostSummaryDto, "scheduledAt" | "status">;

const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", weekday: "short" });
const dayOfYear = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  weekday: "short",
  year: "numeric",
});
const longDay = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "long",
  weekday: "long",
});
const month = new Intl.DateTimeFormat("en-US", { month: "long" });
const monthOfYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short" });

export function monthOf(date: Date, step = 0): Date {
  return new Date(date.getFullYear(), date.getMonth() + step, 1);
}

export function monthName(date: Date): string {
  return month.format(date);
}

export function monthTitle(date: Date): string {
  return monthOfYear.format(date);
}

export function weekdayName(date: Date): string {
  return weekday.format(date);
}

export function longDayName(date: Date): string {
  return longDay.format(date);
}

export function clockTime(date: Date): string {
  return clock.format(date).replaceAll("\u202f", " ").toLowerCase();
}

function dayFrom(date: Date, step: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + step);
}

function dayName(date: Date, now: Date): string {
  const near = new Map([
    [dayFrom(now, -1).getTime(), "Yesterday"],
    [dayFrom(now, 0).getTime(), "Today"],
    [dayFrom(now, 1).getTime(), "Tomorrow"],
  ]).get(dayFrom(date, 0).getTime());

  return near ?? (date.getFullYear() === now.getFullYear() ? day : dayOfYear).format(date);
}

export function dayAndTime(date: Date, now: Date): string {
  return `${dayName(date, now)}, ${clockTime(date)}`;
}

export function dayAndTimeWithin(date: Date, now: Date): string {
  return dayAndTime(date, now).replace(/^(?:Yesterday|Today|Tomorrow)/, (near) =>
    near.toLowerCase(),
  );
}

export function calendarOf<T extends CalendarPost>(posts: readonly T[]): T[] {
  return posts
    .filter(({ status }) => status !== "draft")
    .toSorted((one, other) => Date.parse(one.scheduledAt) - Date.parse(other.scheduledAt));
}

export function calendarDays(
  first: Date,
  now: Date,
  posts: readonly ContentPostSummaryDto[],
): CalendarDay[] {
  const dated = calendarOf(posts).map((post) => ({
    post,
    time: dayFrom(new Date(post.scheduledAt), 0).getTime(),
  }));
  const today = dayFrom(now, 0);
  const daysBefore = (first.getDay() + DAYS_A_WEEK - 1) % DAYS_A_WEEK;
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((daysBefore + daysInMonth) / DAYS_A_WEEK);

  return Array.from({ length: weeks * DAYS_A_WEEK }, (_, index) => {
    const date = dayFrom(first, index - daysBefore);

    return {
      date,
      isInMonth: date.getMonth() === first.getMonth(),
      isPast: date < today,
      isToday: date.getTime() === today.getTime(),
      posts: dated.filter(({ time }) => time === date.getTime()).map(({ post }) => post),
    };
  });
}
