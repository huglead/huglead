import { limits } from "@huglead/shared/constants";
import { licenseState } from "../lib/license.js";

async function withoutLicense(limit: number): Promise<number | null> {
  const { status } = await licenseState();

  return status === "valid" ? null : limit;
}

export async function activeCampaignLimit(): Promise<number | null> {
  return withoutLicense(limits.MAX_ACTIVE_CAMPAIGNS);
}

export async function campaignLimit(): Promise<number | null> {
  return withoutLicense(limits.MAX_CAMPAIGNS);
}
