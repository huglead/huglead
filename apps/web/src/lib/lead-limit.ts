import { limits } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";

export const LEAD_LIMIT_REACHED = `You've used the beta's ${String(limits.MAX_BETA_LEADS_PER_ACCOUNT)} leads, so Huglead can't look for more right now.`;

export function reachedLeadLimit(usage: LeadUsageDto | undefined): number | null {
  const limit = usage?.limit ?? null;

  return usage !== undefined && limit !== null && usage.found >= limit ? limit : null;
}
