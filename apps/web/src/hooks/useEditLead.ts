"use client";

import type { EditLeadContactBody } from "@huglead/shared/validators";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import { useLeadMutation } from "./useLeadMutation";

export interface ContactRef {
  leadId: string;
  organizationId: string;
}

/** Saves what the reader knows about a person. Only their organization sees it. */
export function useEditLead({ leadId, organizationId }: ContactRef) {
  const apiClient = useApiClient();

  return useLeadMutation<EditLeadContactBody>({
    leadId,
    mutationFn: async (json) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].leads[":leadId"].contact.$patch({
            json,
            param: { leadId, organizationId },
          }),
        "Failed to save the contact details",
      );

      return body.data;
    },
    organizationId,
  });
}
