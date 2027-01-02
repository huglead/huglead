"use client";

import { queryKeys } from "@huglead/shared/constants";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getErrorMessage, unwrapJson } from "../lib/api-response";
import { DOMAINS_ERROR_MESSAGES, DOMAINS_FAILED } from "../lib/domains";
import { useApiClient } from "../providers/ApiClientProvider";

export function useRequestCompanyCheck(organizationId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].domains["company-check"].$post({
            param: { organizationId },
          }),
        DOMAINS_FAILED,
      );
    },
    onError: (err) => {
      toast.error(getErrorMessage(err, DOMAINS_FAILED, DOMAINS_ERROR_MESSAGES));
    },
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.organizationDomains(organizationId) }),
  });
}
