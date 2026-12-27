"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadDetailsDto, OpenLeadBody } from "@huglead/shared/dtos";
import { usePresence } from "@huglead/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { unwrapJson } from "../lib/api-response";
import { openedForOf, openPurposeOf, type OpenRequest } from "../lib/lead-draft";
import { useApiClient } from "../providers/ApiClientProvider";

const STAYED_MS = 600;

interface UseOpenLeadInput {
  lead: LeadDetailsDto | undefined;
  leadId: string;
  organizationId: string;
}

type OpenedAt = number | undefined;

export interface OpenLead {
  request: OpenRequest;
  retry: () => void;
}

export function useOpenLead({ lead, leadId, organizationId }: UseOpenLeadInput): OpenLead {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { exiting } = usePresence();
  const queryKey = queryKeys.lead(organizationId, leadId);

  const mutation = useMutation<LeadDetailsDto, Error, OpenLeadBody, OpenedAt>({
    mutationFn: async (opened) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].opened.$post({
            json: opened,
            param: { leadId, organizationId },
          }),
        "Failed to open the lead",
      );

      return body.data;
    },
    onMutate: () => queryClient.getQueryState(queryKey)?.dataUpdateCount,
    onSuccess: (opened, _, before) => {
      const current = queryClient.getQueryState<LeadDetailsDto>(queryKey);

      if (current?.data?.status !== opened.status) {
        return;
      }

      if (current.dataUpdateCount === before) {
        queryClient.setQueryData(queryKey, opened);
      } else {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
  const { isIdle, mutate, reset, variables } = mutation;
  const purpose = openPurposeOf(lead?.status);
  const openedFor = lead === undefined ? null : openedForOf(lead);
  const isDue = purpose !== null && isIdle && !exiting;

  useEffect(() => reset, [openedFor, purpose, reset]);

  useEffect(() => {
    if (!isDue) {
      return;
    }

    const timer = setTimeout(() => mutate({ retry: false }), STAYED_MS);
    return () => clearTimeout(timer);
  }, [isDue, mutate]);

  return {
    request: { isRetry: variables?.retry === true, status: mutation.status },
    retry: () => mutate({ retry: true }),
  };
}
