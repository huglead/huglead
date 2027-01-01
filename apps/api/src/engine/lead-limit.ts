import { repositories } from "@huglead/db";
import {
  GITHUB_REPOSITORY_URL,
  launchStage,
  LICENSE_EMAIL,
  limits,
} from "@huglead/shared/constants";
import type { LeadUsageDto } from "@huglead/shared/dtos";
import { isOwnInstallation } from "@huglead/shared/utils";
import { env } from "../env.js";
import { unlessLicensedAccount } from "../lib/account-license.js";
import { licenseState } from "../lib/license.js";

export interface LimitedLeadUsage extends LeadUsageDto {
  limit: number;
}

type LeadLimit = Pick<LimitedLeadUsage, "license" | "limit">;

const STOPPED =
  "so Huglead has stopped looking for new people. Only the ones who fit become leads. Tell the founder that all their leads stay and that they can go on working with them.";

async function currentLeadLimit(): Promise<LeadLimit | null> {
  if (launchStage !== "beta") {
    return null;
  }

  const limit = limits.MAX_BETA_LEADS_PER_ACCOUNT;
  const license = await licenseState();

  switch (license.status) {
    case "valid":
      return null;
    case "missing":
      return { license: null, limit };
    case "expired":
    case "invalid":
      return { license, limit };
  }
}

export async function accountLeadLimit(): Promise<number | null> {
  const current = await currentLeadLimit();
  return current?.limit ?? null;
}

export async function limitedLeadUsageOf(organizationId: string): Promise<LimitedLeadUsage | null> {
  const current = await unlessLicensedAccount(organizationId, currentLeadLimit());

  return current === null
    ? null
    : { ...current, found: await repositories.lead.countOfAccount(organizationId) };
}

export async function leadUsageOf(organizationId: string): Promise<LeadUsageDto> {
  return (
    (await limitedLeadUsageOf(organizationId)) ?? {
      found: await repositories.lead.countOfAccount(organizationId),
      license: null,
      limit: null,
    }
  );
}

export function isAtLeadLimit(usage: LimitedLeadUsage | null): boolean {
  return usage !== null && usage.found >= usage.limit;
}

function limitReachedStep(limit: number): string {
  const reached = `This account has reached its limit of ${String(limit)} people checked`;

  return isOwnInstallation(env.APP_URL)
    ? `${reached}, ${STOPPED} The public launch is coming soon. Until then they can host Huglead themselves: the code is at ${GITHUB_REPOSITORY_URL}. It stops at ${String(limit)} people checked for each account there too, until they add a license key. There is nothing to buy yet, so don't offer to pay.`
    : `${reached}, which is as far as this installation goes without a license key, ${STOPPED} A license key lifts the limit: they get one by writing to ${LICENSE_EMAIL}, and it goes into LICENSE_KEY on the api.`;
}

export function leadLimitStepOf(usage: LimitedLeadUsage | null): string | null {
  return usage !== null && isAtLeadLimit(usage) ? limitReachedStep(usage.limit) : null;
}

export async function leadLimitStep(organizationId: string): Promise<string | null> {
  return leadLimitStepOf(await limitedLeadUsageOf(organizationId));
}
