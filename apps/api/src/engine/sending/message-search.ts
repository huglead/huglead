import {
  type AccountIdentity,
  type LeadMessage,
  LeadMessageDirection,
  LeadMessageKind,
  LeadMessageState,
  repositories,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { messageIdForms } from "./mail-identity.js";
import type { MessageSearch } from "./message-sender.js";

const CLOCK_DRIFT_MS = time.TWO_MINUTES;

type SearchedMessage = Pick<LeadMessage, "channel" | "id" | "kind" | "leadId" | "organizationId">;

export async function otherAnswersWithoutCopy(message: SearchedMessage): Promise<LeadMessage[]> {
  if (message.kind !== LeadMessageKind.answer) {
    return [];
  }

  const messages = await repositories.leadMessage.listByLead(message);

  return messages.filter(
    ({ channel, direction, id, kind, messageId, state, unipileMessageId }) =>
      id !== message.id &&
      channel === message.channel &&
      kind === LeadMessageKind.answer &&
      direction === LeadMessageDirection.outgoing &&
      state !== LeadMessageState.failed &&
      messageId === null &&
      unipileMessageId === null,
  );
}

export async function searchFor(
  message: SearchedMessage,
  account: AccountIdentity,
  { since, until }: Pick<MessageSearch, "since" | "until">,
): Promise<MessageSearch> {
  const others = await otherAnswersWithoutCopy(message);

  return {
    isTaken: async ({ messageId, unipileMessageId }) =>
      repositories.leadMessage.isHeldByAnother(message, {
        account,
        messageIds: messageIdForms(messageId),
        unipileMessageId,
      }),
    otherTexts: others.map(({ text }) => text),
    since: new Date(since.getTime() - CLOCK_DRIFT_MS),
    until,
  };
}
