"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { LeadDetailsDto, LeadStatus, OpenLeadBody } from "@huglead/shared/dtos";
import { usePresence } from "@huglead/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { unwrapJson } from "../lib/api-response";
import { openPurposeOf, type OpenRequest } from "../lib/lead-draft";
import { useApiClient } from "../providers/ApiClientProvider";

const STAYED_MS = 600;

interface UseOpenLeadInput {
  leadId: string;
  organizationId: string;
  status: LeadStatus | undefined;
}

export interface OpenLead {
  request: OpenRequest;
  retry: () => void;
}

/** Tells the server that the reader stayed with a lead, which starts the paid work for it. */
export function useOpenLead({ leadId, organizationId, status }: UseOpenLeadInput): OpenLead {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { exiting } = usePresence();

  const mutation = useMutation<LeadDetailsDto, Error, OpenLeadBody>({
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
    onSuccess: (opened) => {
      queryClient.setQueryData<LeadDetailsDto>(queryKeys.lead(organizationId, leadId), (current) =>
        current?.status === opened.status ? opened : current,
      );
    },
  });
  const { isIdle, mutate, reset, variables } = mutation;
  const purpose = openPurposeOf(status);
  const isDue = purpose !== null && isIdle && !exiting;

  useEffect(() => reset, [purpose, reset]);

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
