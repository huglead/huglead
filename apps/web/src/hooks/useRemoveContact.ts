"use client";

import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import type { ContactRef } from "./useEditLead";
import { useLeadMutation } from "./useLeadMutation";

/** Takes the person a search found off the lead, and keeps what was typed. */
export function useRemoveContact({ leadId, organizationId }: ContactRef) {
  const apiClient = useApiClient();
  const lookup = apiClient.api.organizations[":organizationId"].leads[":leadId"]["contact-lookup"];

  return useLeadMutation<void>({
    leadId,
    mutationFn: async () => {
      const body = await unwrapJson(
        () => lookup.$delete({ param: { leadId, organizationId } }),
        "Failed to take the person off the lead",
      );

      return body.data;
    },
    organizationId,
  });
}
