import { time } from "@huglead/shared/constants";
import { formatCalendarDate } from "@huglead/shared/utils";

const SECONDS = time.ONE_MINUTE / time.ONE_SECOND;
const MINUTES = time.ONE_HOUR / time.ONE_MINUTE;
const HOURS = time.ONE_DAY / time.ONE_HOUR;
const THIS_EVENING = 8 * time.ONE_HOUR;
const WITHOUT_YEAR = 300 * time.ONE_DAY;

const shortFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short" });
const dayFormat = { day: "numeric", hour: "numeric", minute: "2-digit", month: "short" } as const;
const exactFormat = new Intl.DateTimeFormat("en-US", { ...dayFormat, year: "numeric" });
const secondFormat = new Intl.DateTimeFormat("en-US", {
  ...dayFormat,
  second: "2-digit",
  year: "numeric",
});

function amountOf(count: number, unit: string): string {
  return `${String(count)} ${count === 1 ? unit : `${unit}s`}`;
}

function dayOf(at: number): number {
  const date = new Date(at);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / time.ONE_DAY;
}

/** "In 10 seconds", "In 3 hours", "Tomorrow", "In 4 days". */
export function untilText(at: number, now: number): string {
  const distance = at - now;

  if (distance < time.ONE_SECOND) {
    return "Now";
  }

  const seconds = Math.ceil(distance / time.ONE_SECOND);

  if (seconds < SECONDS) {
    return `In ${amountOf(seconds, "second")}`;
  }

  const minutes = Math.round(distance / time.ONE_MINUTE);

  if (minutes < MINUTES) {
    return `In ${amountOf(minutes, "minute")}`;
  }

  const days = dayOf(at) - dayOf(now);

  if (days === 0 || distance < THIS_EVENING) {
    return `In ${amountOf(Math.round(distance / time.ONE_HOUR), "hour")}`;
  }

  return days === 1 ? "Tomorrow" : `In ${String(days)} days`;
}

/** "3 hours left", "2 days left". */
export function timeLeftText(at: number, now: number): string {
  const distance = at - now;
  const minutes = Math.max(1, Math.round(distance / time.ONE_MINUTE));

  if (minutes < MINUTES) {
    return `${amountOf(minutes, "minute")} left`;
  }

  const hours = Math.round(distance / time.ONE_HOUR);

  return hours < HOURS
    ? `${amountOf(hours, "hour")} left`
    : `${amountOf(Math.round(distance / time.ONE_DAY), "day")} left`;
}

/** "Dec 20" also in January, and with the year once that could be another December. */
export function dayText(at: string, now: number): string {
  return now - Date.parse(at) < WITHOUT_YEAR
    ? shortFormat.format(Date.parse(at))
    : formatCalendarDate(at, now);
}

/** The whole date, and to the second for what happens within the hour. */
export function exactTimeText(at: number, now: number): string {
  const isSoon = at > now && at - now < time.ONE_HOUR;
  return (isSoon ? secondFormat : exactFormat).format(at).replaceAll("\u202f", " ");
}
