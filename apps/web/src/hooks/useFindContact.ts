"use client";

import type { EditLeadContactBody } from "@huglead/shared/validators";
import { unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import type { ContactRef } from "./useEditLead";
import { useLeadMutation } from "./useLeadMutation";

/** Starts one search for a person. Typed details are saved with it. */
export function useFindContact({ leadId, organizationId }: ContactRef) {
  const apiClient = useApiClient();
  const lookup = apiClient.api.organizations[":organizationId"].leads[":leadId"]["contact-lookup"];

  return useLeadMutation<EditLeadContactBody>({
    leadId,
    mutationFn: async (json) => {
      const body = await unwrapJson(
        () => lookup.$post({ json, param: { leadId, organizationId } }),
        "Failed to start the search",
      );

      return body.data;
    },
    organizationId,
  });
}
