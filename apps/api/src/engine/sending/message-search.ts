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

/** Among these a message is told apart by its words, because its lead may get several. */
const TOLD_APART_FROM: Readonly<Record<LeadMessageKind, ReadonlySet<LeadMessageKind>>> = {
  answer: new Set([LeadMessageKind.answer, LeadMessageKind.step]),
  first: new Set(),
  request: new Set(),
  step: new Set([LeadMessageKind.answer, LeadMessageKind.first, LeadMessageKind.step]),
};

export async function othersWithoutCopy(message: SearchedMessage): Promise<LeadMessage[]> {
  const kinds = TOLD_APART_FROM[message.kind];

  if (kinds.size === 0) {
    return [];
  }

  const messages = await repositories.leadMessage.listByLead(message);

  return messages.filter(
    ({ channel, direction, id, kind, messageId, state, unipileMessageId }) =>
      id !== message.id &&
      channel === message.channel &&
      kinds.has(kind) &&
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
  const others = await othersWithoutCopy(message);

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
