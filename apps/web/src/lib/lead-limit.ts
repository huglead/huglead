import { limits } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";
import { isSelfHosted } from "./self-hosted";

interface LeadLimitCopy {
  note: string;
  stopped: string;
}

const BETA_LEADS = String(limits.MAX_BETA_LEADS_PER_ACCOUNT);

export const LEAD_LIMIT_REACHED = isSelfHosted
  ? `This account has reached ${BETA_LEADS} leads, so Huglead can't look for more right now.`
  : `You've used the beta's ${BETA_LEADS} leads, so Huglead can't look for more right now.`;

export function leadLimitCopy(limit: number): LeadLimitCopy {
  return isSelfHosted
    ? {
        note: `This account has reached ${String(limit)} leads, so Huglead has stopped looking for new ones.`,
        stopped: `The search has stopped, because this account has reached ${String(limit)} leads.`,
      }
    : {
        note: `The beta's ${String(limit)} leads are used up, so Huglead has stopped looking for new ones.`,
        stopped: `The search has stopped, because the beta's ${String(limit)} leads are used up.`,
      };
}

export function leadCountLabel(found: number, limit: number): string {
  return found > limit
    ? `${found.toLocaleString("en-US")} leads, limit ${String(limit)}`
    : `${String(found)} of ${String(limit)} leads`;
}

export function reachedLeadLimit(usage: LeadUsageDto | undefined): number | null {
  const limit = usage?.limit ?? null;

  return usage !== undefined && limit !== null && usage.found >= limit ? limit : null;
}
