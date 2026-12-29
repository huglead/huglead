"use client";

import type { SendLeadEmailBody } from "@huglead/shared/validators";
import { unwrapJson } from "../lib/api-response";
import { withUnconfirmedFirst } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useConversationPress } from "./useConversationPress";
import type { LeadConversationRef } from "./useLeadConversation";

export function useSendLeadEmail({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();

  return useConversationPress<SendLeadEmailBody>(
    { leadId, organizationId },
    {
      name: "send",
      press: async (seen) => {
        const body = await unwrapJson(
          () =>
            apiClient.api.organizations[":organizationId"].leads[
              ":leadId"
            ].messages.email.send.$post({ json: seen, param: { leadId, organizationId } }),
          "Failed to send the email",
        );

        return body.data;
      },
      withUnconfirmed: (conversation, seen) =>
        withUnconfirmedFirst(conversation, { channel: "email", seen }),
    },
  );
}
