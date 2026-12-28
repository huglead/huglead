import { time } from "@huglead/shared/constants";
import { savesData } from "../../lib/saves-data";
import { safeGetItem, safeSetItem } from "../../lib/storage";
import { storageKeys } from "../../lib/storage-keys";

export function isTooSlowHere(now = Date.now()): boolean {
  const at = Number(safeGetItem(storageKeys.livingRangeStill) ?? Number.NaN);

  return now - at < time.THIRTY_DAYS;
}

export function rememberTooSlow(now = Date.now()): void {
  safeSetItem(storageKeys.livingRangeStill, String(now));
}

export function prefersStill(): boolean {
  return (
    savesData() ||
    matchMedia("(prefers-reduced-data: reduce)").matches ||
    matchMedia(REDUCED_MOTION).matches
  );
}

export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
