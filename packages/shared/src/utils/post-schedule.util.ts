import { time } from "../constants/time.constant.js";

export function canPostAt(at: Date, now: Date): boolean {
  const ahead = at.getTime() - now.getTime();
  return ahead > 0 && ahead <= time.ONE_YEAR;
}
