"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { CampaignListDto, KeywordSuggestionsDto, ProductDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { withCampaign } from "../lib/campaigns";
import {
  keywordIdeasOutcome,
  withSuggestions,
  type KeywordIdeasOutcome,
} from "../lib/keyword-ideas";
import { useApiClient } from "../providers/ApiClientProvider";

export interface KeywordIdeas {
  ask: () => void;
  isAsking: boolean;
  outcome: KeywordIdeasOutcome | null;
}

export function useKeywordIdeas(organizationId: string, campaignId?: string): KeywordIdeas {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  const {
    data: answer,
    isIdle,
    isPending,
    mutate,
  } = useMutation<KeywordSuggestionsDto>({
    mutationFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].product["keyword-suggestions"].$post({
            param: { organizationId },
            query: { campaign: campaignId },
          }),
        "Failed to suggest more keywords",
      );

      return body.data;
    },
    onSuccess: async (suggested) => {
      const productKey = queryKeys.organizationProduct(organizationId);

      if (suggested.status === "refused") {
        if (suggested.reason === "not_ready") {
          await queryClient.invalidateQueries({ queryKey: productKey });
        }

        return;
      }

      const { keywordSuggestions } = suggested.product;

      if (campaignId === undefined) {
        await queryClient.cancelQueries({ queryKey: productKey });
        queryClient.setQueryData<ProductDto | null>(
          productKey,
          (product) => product && withSuggestions(product, keywordSuggestions),
        );
      } else {
        const campaignsKey = queryKeys.organizationCampaigns(organizationId);
        await queryClient.cancelQueries({ queryKey: campaignsKey });
        queryClient.setQueryData<CampaignListDto>(
          campaignsKey,
          (list) =>
            list &&
            withCampaign(list, campaignId, (campaign) =>
              withSuggestions(campaign, keywordSuggestions),
            ),
        );
      }
    },
  });

  return {
    ask: () => {
      if (!isPending) {
        mutate();
      }
    },
    isAsking: isPending,
    outcome: isIdle || isPending ? null : keywordIdeasOutcome(answer),
  };
}
