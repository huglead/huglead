import type { CampaignProduct } from "@huglead/db";
import { rowVersionOf } from "../row-version.js";

type Rows = Pick<CampaignProduct, "rows">;

interface ReadProfile {
  isOfCompany: boolean;
  version: string | undefined;
}

export function profileVersionOf({ rows: { campaign, product } }: Rows): string {
  return `${rowVersionOf(product)}-${rowVersionOf(campaign)}`;
}

export function isAsRead(profile: Rows, { isOfCompany, version }: ReadProfile): boolean {
  if (version === undefined) {
    return true;
  }

  return isOfCompany
    ? version.split("-")[0] === rowVersionOf(profile.rows.product)
    : version === profileVersionOf(profile);
}
