"use client";

import type { CampaignDto } from "@huglead/shared/dtos";
import type { SetCampaignStatusBody } from "@huglead/shared/validators";
import { useMutation } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { withCampaign } from "../lib/campaigns";
import { useApiClient } from "../providers/ApiClientProvider";
import { useShowCampaigns } from "./useShowCampaigns";

interface UseSetCampaignStatusOptions {
  campaignId: string;
  organizationId: string;
}

export function useSetCampaignStatus({
  campaignId,
  organizationId,
}: Readonly<UseSetCampaignStatusOptions>) {
  const apiClient = useApiClient();
  const showCampaigns = useShowCampaigns(organizationId);

  return useMutation<CampaignDto, Error, SetCampaignStatusBody["status"]>({
    mutationFn: async (status) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].campaigns[":campaignId"].status.$put({
            json: { status },
            param: { campaignId, organizationId },
          }),
        "Failed to change the campaign",
      );

      return body.data;
    },
    onSuccess: async (saved) =>
      showCampaigns((list) => withCampaign(list, campaignId, () => saved)),
  });
}
