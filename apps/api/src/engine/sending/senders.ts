import {
  MessageChannel,
  type OutgoingMessage,
  type ProviderIds,
  type SentFacts,
} from "@huglead/db";
import { limits } from "@huglead/shared/constants";
import { findSentEmail, readEmailFacts, sendEmail } from "../vendors/unipile-email.js";

type MessageText = Pick<OutgoingMessage, "sendTo" | "subject" | "text">;

export interface MessageSearch {
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
}

export interface MessageSender {
  complete: (accountId: string, facts: SentFacts) => Promise<SentFacts | null>;
  find: (
    accountId: string,
    message: MessageText,
    search: MessageSearch,
  ) => Promise<SentFacts | null>;
  firstMessagesPerDay: number;
  send: (
    accountId: string,
    message: MessageText,
    repliesTo: ProviderIds | null,
  ) => Promise<SentFacts>;
}

const emailSender: MessageSender = {
  complete: async (accountId, { messageId, unipileMessageId }) => {
    if (unipileMessageId === null) {
      return null;
    }

    const known = await readEmailFacts(accountId, unipileMessageId);
    return { ...known, messageId: messageId ?? known.messageId };
  },
  find: async (accountId, { sendTo, subject }, search) =>
    findSentEmail(accountId, { ...search, sendTo, subject: subject ?? "" }),
  firstMessagesPerDay: limits.MAX_FIRST_EMAILS_PER_DAY,
  send: async (accountId, { sendTo, subject, text }, repliesTo) =>
    sendEmail(accountId, {
      repliesTo: repliesTo?.unipileMessageId ?? null,
      sendTo,
      subject: subject ?? "",
      text,
    }),
};

const SENDERS: ReadonlyMap<MessageChannel, MessageSender> = new Map([
  [MessageChannel.email, emailSender],
]);

export function senderOf(channel: MessageChannel): MessageSender {
  const sender = SENDERS.get(channel);

  if (sender === undefined) {
    throw new Error(`Huglead can't send on the channel ${channel}`);
  }

  return sender;
}
