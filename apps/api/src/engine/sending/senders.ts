import { MessageChannel, type OutgoingMessage, type ProviderIds } from "@huglead/db";
import { limits } from "@huglead/shared/constants";
import { findSentEmail, readEmailIds, sendEmail } from "../vendors/unipile-email.js";

type MessageText = Pick<OutgoingMessage, "sendTo" | "subject" | "text">;

export interface MessageSender {
  complete: (accountId: string, ids: ProviderIds) => Promise<ProviderIds | null>;
  dailyLimit: number;
  find: (accountId: string, message: MessageText, since: Date) => Promise<ProviderIds | null>;
  send: (accountId: string, message: MessageText) => Promise<ProviderIds>;
}

const emailSender: MessageSender = {
  complete: async (accountId, { messageId, unipileMessageId }) => {
    if (unipileMessageId === null) {
      return null;
    }

    const known = await readEmailIds(accountId, unipileMessageId);
    return { ...known, messageId: messageId ?? known.messageId };
  },
  dailyLimit: limits.MAX_FIRST_EMAILS_PER_DAY,
  find: async (accountId, { sendTo, subject }, since) =>
    findSentEmail(accountId, { sendTo, since, subject: subject ?? "" }),
  send: async (accountId, { sendTo, subject, text }) =>
    sendEmail(accountId, { sendTo, subject: subject ?? "", text }),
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
