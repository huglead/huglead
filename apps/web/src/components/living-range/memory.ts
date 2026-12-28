import { time } from "@huglead/shared/constants";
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
  const connection: unknown = Reflect.get(navigator, "connection");
  const savesData =
    typeof connection === "object" &&
    connection !== null &&
    Reflect.get(connection, "saveData") === true;

  return (
    savesData ||
    matchMedia("(prefers-reduced-data: reduce)").matches ||
    matchMedia(REDUCED_MOTION).matches
  );
}

export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
