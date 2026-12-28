import { time } from "@huglead/shared/constants";

export const DEMO_NOW = Date.parse("2026-12-14T10:30:00.000Z");

export function hoursAgo(hours: number): string {
  return new Date(DEMO_NOW - hours * time.ONE_HOUR).toISOString();
}
