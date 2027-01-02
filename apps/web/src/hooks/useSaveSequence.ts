"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SequenceDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrapJson } from "../lib/api-response";
import type { SequenceSave } from "../lib/sequence-saving";
import { useApiClient } from "../providers/ApiClientProvider";
import type { CampaignOfSequence } from "./useSequence";

const FAILED_TEXT = "Failed to save the sequence";

export function useSaveSequence(param: CampaignOfSequence) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { campaignId, organizationId } = param;
  const { sequence } = apiClient.api.organizations[":organizationId"].campaigns[":campaignId"];

  return useMutation<SequenceDto, Error, SequenceSave>({
    mutationFn: async (save) => {
      const { version } = save;
      const body = await unwrapJson(
        () =>
          save.kind === "change"
            ? sequence.steps.$put({ json: { steps: [...save.steps], version }, param })
            : sequence[save.kind].$post({ json: { version }, param }),
        FAILED_TEXT,
      );

      return body.data;
    },
    onSuccess: async (saved) => {
      const queryKey = queryKeys.organizationSequence(organizationId, campaignId);

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<SequenceDto | null>(queryKey, saved);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organizationSequences(organizationId),
        refetchType: "none",
      });
    },
  });
}
