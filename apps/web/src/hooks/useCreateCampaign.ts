"use client";

import type { CreatedCampaignDto } from "@huglead/shared/dtos";
import type { CreateCampaignBody } from "@huglead/shared/validators";
import { useMutation } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { withNewCampaign } from "../lib/campaigns";
import { useApiClient } from "../providers/ApiClientProvider";
import { useShowCampaigns } from "./useShowCampaigns";

export function useCreateCampaign(organizationId: string) {
  const apiClient = useApiClient();
  const showCampaigns = useShowCampaigns(organizationId);

  return useMutation<CreatedCampaignDto, Error, CreateCampaignBody>({
    mutationFn: async (json) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].campaigns.$post({
            json,
            param: { organizationId },
          }),
        "Failed to create the campaign",
      );

      return body.data;
    },
    onSuccess: async ({ campaign }) => showCampaigns((list) => withNewCampaign(list, campaign)),
  });
}
