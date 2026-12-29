"use client";

import type { SendLeadMessageBody } from "@huglead/shared/validators";
import { unwrapJson } from "../lib/api-response";
import { withUnconfirmedFirst } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useConversationPress } from "./useConversationPress";
import type { LeadConversationRef } from "./useLeadConversation";

export function useSendLeadMessage({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();

  return useConversationPress<SendLeadMessageBody>(
    { leadId, organizationId },
    {
      name: "message",
      press: async (seen) => {
        const body = await unwrapJson(
          () =>
            apiClient.api.organizations[":organizationId"].leads[
              ":leadId"
            ].messages.direct.send.$post({ json: seen, param: { leadId, organizationId } }),
          "Failed to send the message",
        );

        return body.data;
      },
      withUnconfirmed: (conversation, seen) =>
        withUnconfirmedFirst(conversation, { channel: "direct", seen }),
    },
  );
}
