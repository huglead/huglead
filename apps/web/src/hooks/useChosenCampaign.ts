"use client";

import { chosenCampaign } from "../lib/campaigns";
import { useOrganizationCampaigns } from "./useOrganizationCampaigns";
import { useOrganizationProduct } from "./useOrganizationProduct";
import { useRequestedCampaignId } from "./useRequestedCampaignId";

interface UseChosenCampaignOptions {
  enabled?: boolean;
}

export function useChosenCampaign(
  organizationId: string,
  { enabled = true }: UseChosenCampaignOptions = {},
) {
  const { data: product } = useOrganizationProduct(organizationId);
  const {
    data: list,
    isError,
    isLoading,
    refetch,
  } = useOrganizationCampaigns(organizationId, {
    enabled: enabled && product?.status !== "building",
  });
  const requestedId = useRequestedCampaignId();

  return {
    campaign: chosenCampaign(list?.campaigns ?? [], requestedId),
    isError,
    isLoading,
    list,
    refetch,
    requestedId,
  };
}
