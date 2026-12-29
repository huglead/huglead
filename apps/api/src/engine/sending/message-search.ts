import { type LeadMessage, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { messageIdForms } from "./mail-identity.js";
import type { MessageSearch } from "./message-sender.js";

const CLOCK_DRIFT_MS = time.TWO_MINUTES;

export function searchFor(
  message: Pick<LeadMessage, "id" | "sendingAccountId">,
  pressedAt: Date,
): MessageSearch {
  return {
    isTaken: async ({ messageId, unipileMessageId }) =>
      repositories.leadMessage.isHeldByAnother(message, {
        messageIds: messageIdForms(messageId),
        unipileMessageId,
      }),
    since: new Date(pressedAt.getTime() - CLOCK_DRIFT_MS),
  };
}
