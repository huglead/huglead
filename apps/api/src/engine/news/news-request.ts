import type { ContentSettings } from "@huglead/db";
import type { NewsDto } from "@huglead/shared/dtos";
import { engineConstants } from "../constants.js";

export type NewsSettings = Omit<ContentSettings, "organizationId">;

const { refreshMs, requestLifetimeMs } = engineConstants.contentNews;

export function newsStatusOf(
  { newsFailedAt, newsRequestedAt }: NewsSettings,
  now: Date,
): NewsDto["status"] {
  if (newsRequestedAt !== null && newsRequestedAt.getTime() > now.getTime() - requestLifetimeMs) {
    return "searching";
  }

  return newsFailedAt !== null || newsRequestedAt !== null ? "failed" : "ready";
}

export function isNewsDue({ isOn, newsFetchedAt }: NewsSettings, now: Date): boolean {
  return isOn && (newsFetchedAt === null || newsFetchedAt.getTime() <= now.getTime() - refreshMs);
}
