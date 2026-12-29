"use client";

import type { PostLeadCommentBody } from "@huglead/shared/validators";
import { unwrapJson } from "../lib/api-response";
import { withUnconfirmedFirst } from "../lib/lead-sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useConversationPress } from "./useConversationPress";
import type { LeadConversationRef } from "./useLeadConversation";

export function usePostLeadComment({ leadId, organizationId }: LeadConversationRef) {
  const apiClient = useApiClient();

  return useConversationPress<PostLeadCommentBody>(
    { leadId, organizationId },
    {
      name: "comment",
      press: async (seen) => {
        const body = await unwrapJson(
          () =>
            apiClient.api.organizations[":organizationId"].leads[
              ":leadId"
            ].messages.reply.send.$post({ json: seen, param: { leadId, organizationId } }),
          "Failed to post the comment",
        );

        return body.data;
      },
      withUnconfirmed: (conversation, seen) =>
        withUnconfirmedFirst(conversation, { channel: "reply", seen }),
    },
  );
}
