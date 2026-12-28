"use client";

import { errors, httpStatus } from "@huglead/shared/constants";
import type { CampaignDto } from "@huglead/shared/dtos";
import type { UpdateCampaignBody } from "@huglead/shared/validators";
import { useMutation } from "@tanstack/react-query";
import { ApiError, unwrapJson } from "../lib/api-response";
import { withCampaign } from "../lib/campaigns";
import { saveFromLatest, type ChangesFrom } from "../lib/save-from-latest";
import { useApiClient } from "../providers/ApiClientProvider";
import { fetchOrganizationCampaigns } from "./useOrganizationCampaigns";
import { useShowCampaigns } from "./useShowCampaigns";

const FAILED_TEXT = "Couldn't save your changes. Please try again.";

interface UseUpdateCampaignOptions {
  campaignId: string;
  organizationId: string;
}

type CampaignChanges = ChangesFrom<CampaignDto, UpdateCampaignBody> | UpdateCampaignBody;

export function useUpdateCampaign({
  campaignId,
  organizationId,
}: Readonly<UseUpdateCampaignOptions>) {
  const apiClient = useApiClient();
  const showCampaigns = useShowCampaigns(organizationId);

  const readLatest = async (): Promise<CampaignDto> => {
    const { campaigns } = await fetchOrganizationCampaigns(apiClient, organizationId, FAILED_TEXT);
    const latest = campaigns.find(({ id }) => id === campaignId);

    if (latest === undefined) {
      throw new ApiError(errors.NOT_FOUND, httpStatus.NOT_FOUND);
    }

    return latest;
  };

  const send = async (json: UpdateCampaignBody, version?: number): Promise<CampaignDto> => {
    const body = await unwrapJson(
      () =>
        apiClient.api.organizations[":organizationId"].campaigns[":campaignId"].$patch({
          json,
          param: { campaignId, organizationId },
          query: { version },
        }),
      FAILED_TEXT,
    );

    return body.data;
  };

  return useMutation<CampaignDto, Error, CampaignChanges>({
    mutationFn: async (changes) =>
      typeof changes === "function"
        ? saveFromLatest({ changesFrom: changes, readLatest, send })
        : send(changes),
    onSuccess: async (saved) =>
      showCampaigns((list) => withCampaign(list, campaignId, () => saved)),
    scope: { id: `campaign:${campaignId}` },
  });
}
