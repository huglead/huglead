"use client";

import { useMutation } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { toTargetingSuggestion, type TargetingSuggestion } from "../lib/targeting-suggestion";
import { finishSaves } from "../lib/unsaved-changes";
import { useApiClient } from "../providers/ApiClientProvider";

interface TargetingSuggestionOptions {
  campaignId: string;
  organizationId: string;
}

export function useTargetingSuggestion({
  campaignId,
  organizationId,
}: Readonly<TargetingSuggestionOptions>) {
  const apiClient = useApiClient();

  return useMutation<TargetingSuggestion>({
    mutationFn: async () => {
      await finishSaves();
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].product["targeting-draft"].$post({
            param: { organizationId },
            query: { campaign: campaignId },
          }),
        "Failed to suggest who to look for",
      );

      return toTargetingSuggestion(body.data);
    },
  });
}
