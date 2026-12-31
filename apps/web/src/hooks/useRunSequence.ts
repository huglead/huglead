"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SequenceDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { runErrorText, type SequenceRun } from "../lib/sequence-start";
import { useApiClient } from "../providers/ApiClientProvider";
import type { CampaignOfSequence } from "./useSequence";

export function useRunSequence(param: CampaignOfSequence) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { campaignId, organizationId } = param;
  const { sequence } = apiClient.api.organizations[":organizationId"].campaigns[":campaignId"];
  const queryKey = queryKeys.organizationSequence(organizationId, campaignId);

  return useMutation<SequenceDto, Error, SequenceRun>({
    mutationFn: async (json) => {
      const body = await unwrapJson(
        () =>
          "status" in json
            ? sequence.status.$put({ json, param })
            : sequence.start.$post({ json, param }),
        "Failed to run the sequence",
      );

      return body.data;
    },
    onError: async (err) => {
      toast.error(runErrorText(err));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSending(organizationId),
        }),
      ]);
    },
    onSuccess: async (run) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<SequenceDto | null>(queryKey, run);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organizationSequences(organizationId),
      });
    },
  });
}
