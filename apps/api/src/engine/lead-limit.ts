import { repositories } from "@huglead/db";
import { emails, GITHUB_REPOSITORY_URL, launchStage, limits } from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";

export interface LimitedLeadUsage extends LeadUsageDto {
  limit: number;
}

export function accountLeadLimit(): number | null {
  return launchStage === "beta" ? limits.MAX_BETA_LEADS_PER_ACCOUNT : null;
}

export async function limitedLeadUsageOf(organizationId: string): Promise<LimitedLeadUsage | null> {
  const limit = accountLeadLimit();

  if (limit === null) {
    return null;
  }

  const found = await repositories.lead.countOfAccount(organizationId);
  return { found: Math.min(found, limit), limit };
}

export async function leadUsageOf(organizationId: string): Promise<LeadUsageDto> {
  const limited = await limitedLeadUsageOf(organizationId);
  return limited ?? { found: await repositories.lead.countOfAccount(organizationId), limit: null };
}

export function isAtLeadLimit(usage: LimitedLeadUsage | null): boolean {
  return usage !== null && usage.found >= usage.limit;
}

export function leadLimitStepOf(usage: LimitedLeadUsage | null): string | null {
  return usage !== null && isAtLeadLimit(usage)
    ? `The beta's ${String(usage.limit)} leads are used up, so Huglead has stopped looking for new people. Tell the founder that all their leads stay and that they can go on working with them. The public launch is coming soon. Until then they can run Huglead themselves: the code is at ${GITHUB_REPOSITORY_URL}, and a license key lifts the limit there. They get one by writing to ${emails.hello}. There is nothing to buy yet, so don't offer to pay.`
    : null;
}

export async function leadLimitStep(organizationId: string): Promise<string | null> {
  return leadLimitStepOf(await limitedLeadUsageOf(organizationId));
}
