import { limits } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";

interface LeadLimitCopy {
  note: string;
  stopped: string;
}

export const PEOPLE_CHECKED_HINT = "Only the ones who fit become leads.";

function limitReached(limit: number): string {
  return `reached its limit of ${String(limit)} people checked`;
}

export const LEAD_LIMIT_REACHED = `This account has ${limitReached(limits.MAX_BETA_LEADS_PER_ACCOUNT)}, so Huglead can't look for more right now.`;

export function leadLimitCopy(limit: number): LeadLimitCopy {
  return {
    note: `This account has ${limitReached(limit)}, so Huglead has stopped looking for new ones.`,
    stopped: `The search has stopped, because this account has ${limitReached(limit)}.`,
  };
}

export function leadCountLabel(found: number, limit: number): string {
  return found > limit
    ? `${found.toLocaleString("en-US")} people checked`
    : `${String(found)} of ${String(limit)} people checked`;
}

export function reachedLeadLimit(usage: LeadUsageDto | undefined): number | null {
  const limit = usage?.limit ?? null;

  return usage !== undefined && limit !== null && usage.found >= limit ? limit : null;
}
