import { type AccountIdentity, type LeadMessage, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { messageIdForms } from "./mail-identity.js";
import type { MessageSearch } from "./message-sender.js";

const CLOCK_DRIFT_MS = time.TWO_MINUTES;

export function searchFor(
  message: Pick<LeadMessage, "id" | "organizationId">,
  account: AccountIdentity,
  { since, until }: Pick<MessageSearch, "since" | "until">,
): MessageSearch {
  return {
    isTaken: async ({ messageId, unipileMessageId }) =>
      repositories.leadMessage.isHeldByAnother(message, {
        account,
        messageIds: messageIdForms(messageId),
        unipileMessageId,
      }),
    since: new Date(since.getTime() - CLOCK_DRIFT_MS),
    until,
  };
}
