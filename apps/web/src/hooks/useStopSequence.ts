"use client";

import { httpStatus, queryKeys, time } from "@huglead/shared/constants";
import type { LeadInSequenceDto } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, unwrapJson } from "../lib/api-response";
import { firstNameOf } from "../lib/lead-conversation";
import { useApiClient } from "../providers/ApiClientProvider";
import type { LeadOfSequence } from "./useLeadInSequence";

const UNDO_MS = 8 * time.ONE_SECOND;

function failureText(error: Error, isStopped: boolean): string {
  return !isStopped && error instanceof ApiError && error.status === httpStatus.CONFLICT
    ? "It's too late to undo that."
    : "That didn't work. Try again.";
}

/** Stops the sequence for a lead, and brings them back when it is undone. */
export function useStopSequence({ campaignId, leadId, organizationId }: LeadOfSequence) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const lead = apiClient.api.organizations[":organizationId"].leads[":leadId"];

  const mutation = useMutation<LeadInSequenceDto, Error, boolean>({
    mutationFn: async (isStopped) => {
      const body = await unwrapJson(
        () => lead.sequence.$put({ json: { isStopped }, param: { leadId, organizationId } }),
        "Failed to change the sequence of the lead",
      );

      return body.data;
    },
    onError: (error, isStopped) => {
      toast.error(failureText(error, isStopped));
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSequence(organizationId, campaignId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizationSequences(organizationId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.leadLists(organizationId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.lead(organizationId, leadId) }),
      ]);
    },
    onSuccess: async (changed, isStopped) => {
      const queryKey = queryKeys.organizationSequenceLead(organizationId, campaignId, leadId);

      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, changed);

      if (isStopped && changed.outcome === "stopped") {
        toast.success(`Stopped for ${firstNameOf(changed.lead.name)}`, {
          action: { label: "Undo", onClick: () => mutation.mutate(false) },
          duration: UNDO_MS,
        });
      }
    },
    scope: { id: `sequence-lead:${leadId}` },
  });

  return mutation;
}
