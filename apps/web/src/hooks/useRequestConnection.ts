"use client";

import type { RequestLeadConnectionBody } from "@huglead/shared/validators";
import { unwrapJson } from "../lib/api-response";
import { withUnconfirmedRequest } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useConversationPress } from "./useConversationPress";
import type { LeadConversationRef } from "./useLeadConversation";

export function useRequestConnection({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();

  return useConversationPress<RequestLeadConnectionBody>(
    { leadId, organizationId },
    {
      name: "request",
      press: async (seen) => {
        const body = await unwrapJson(
          () =>
            apiClient.api.organizations[":organizationId"].leads[":leadId"][
              "connection-request"
            ].$post({ json: seen, param: { leadId, organizationId } }),
          "Failed to send the connection request",
        );

        return body.data;
      },
      withUnconfirmed: withUnconfirmedRequest,
    },
  );
}
