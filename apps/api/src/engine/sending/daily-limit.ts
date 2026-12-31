import type { AccountAtUnipile } from "@huglead/db";
import { limits, time } from "@huglead/shared/constants";
import type { PlaceLimit } from "../../lib/claim-places.js";

export type AccountAtProvider = Pick<AccountAtUnipile, "id" | "providerUserId">;

interface DailyLimit {
  count: number;
  name: string;
}

export function ownerOf({ id, providerUserId }: AccountAtProvider): string {
  return providerUserId ?? id;
}

export function dailyLimitOf(account: AccountAtProvider, { count, name }: DailyLimit): PlaceLimit {
  return { count, key: `sending:${name}:${ownerOf(account)}`, lifetimeMs: time.ONE_DAY };
}

export function profileLimitOf(account: AccountAtProvider): PlaceLimit {
  return dailyLimitOf(account, { count: limits.MAX_LINKEDIN_PROFILES_PER_DAY, name: "profile" });
}
