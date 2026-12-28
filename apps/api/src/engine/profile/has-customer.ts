import type { CampaignProduct } from "@huglead/db";

export function hasCustomer({ icp, keywordSuggestions, offer, status }: CampaignProduct): boolean {
  return status !== "building" && offer !== "" && icp !== "" && keywordSuggestions.length > 0;
}
