"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SequenceDto } from "@huglead/shared/dtos";
import type { PickSequenceBody } from "@huglead/shared/validators";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";

interface UsePickSequenceOptions {
  campaignId: string;
  organizationId: string;
}

export function usePickSequence({ campaignId, organizationId }: Readonly<UsePickSequenceOptions>) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation<SequenceDto, Error, PickSequenceBody>({
    mutationFn: async (json) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].campaigns[":campaignId"].sequence.$post({
            json,
            param: { campaignId, organizationId },
          }),
        "Failed to pick the sequence",
      );

      return body.data;
    },
    onSuccess: async (sequence) => {
      const queryKey = queryKeys.organizationSequence(organizationId, campaignId);

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<SequenceDto | null>(queryKey, sequence);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organizationSequences(organizationId),
      });
    },
  });
}
