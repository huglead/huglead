import { limits } from "@huglead/shared/constants";
import { licenseState } from "../lib/license.js";

export async function activeCampaignLimit(): Promise<number | null> {
  const { status } = await licenseState();

  return status === "valid" ? null : limits.MAX_ACTIVE_CAMPAIGNS;
}
