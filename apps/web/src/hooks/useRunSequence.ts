"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SequenceDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { needsNewStart, runErrorText, type SequenceRun } from "../lib/sequence-start";
import { useApiClient } from "../providers/ApiClientProvider";
import type { CampaignOfSequence } from "./useSequence";

export function useRunSequence(param: CampaignOfSequence) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { campaignId, organizationId } = param;
  const { sequence } = apiClient.api.organizations[":organizationId"].campaigns[":campaignId"];
  const queryKey = queryKeys.organizationSequence(organizationId, campaignId);

  return useMutation<SequenceDto, Error, SequenceRun>({
    mutationFn: async (run) => {
      const ask = async () => {
        switch (run.kind) {
          case "done":
            return sequence.done.$post({ json: { version: run.version }, param });
          case "edit":
            return sequence.edit.$post({ param });
          case "start":
            return sequence.start.$post({
              json: { timeZone: run.timeZone, version: run.version },
              param,
            });
          case "switch":
            return sequence.status.$put({ json: { status: run.status }, param });
        }
      };
      const body = await unwrapJson(ask, "Failed to run the sequence");

      return body.data;
    },
    onError: async (err, run) => {
      if (!needsNewStart(err, run)) {
        toast.error(runErrorText(err));
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSending(organizationId),
        }),
      ]);
    },
    onSuccess: async (sequenceNow, { kind }) => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<SequenceDto | null>(queryKey, sequenceNow);

      if (kind === "done") {
        toast.success("Saved");
      }

      await queryClient.invalidateQueries({
        queryKey: queryKeys.organizationSequences(organizationId),
      });
    },
  });
}
