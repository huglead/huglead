"use client";

import { analyticsEvents, queryKeys } from "@huglead/shared/constants";
import type { BetaStartDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { captureAnalyticsEvent } from "../lib/analytics";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useCacheOrganizationChanges, useRefreshOrganizations } from "./useOrganizations";

export function useStartBeta(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const cacheOrganizationChanges = useCacheOrganizationChanges();
  const refreshOrganizations = useRefreshOrganizations();

  return useMutation<BetaStartDto>({
    mutationFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].beta.$post({
            param: { organizationId },
          }),
        "Failed to start the search",
      );

      return body.data;
    },
    onError: refreshOrganizations,
    onSuccess: ({ status }) => {
      if (status === "refused") {
        refreshOrganizations();
        return;
      }

      captureAnalyticsEvent(analyticsEvents.onboardingCompleted, {
        organization_id: organizationId,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.organizationProduct(organizationId),
        refetchType: "none",
      });
      cacheOrganizationChanges(organizationId, {
        accessState: "normal",
        onboardingRequired: false,
      });
    },
  });
}
