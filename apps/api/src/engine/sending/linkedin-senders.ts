import {
  LeadMessageFailure,
  LeadMessageKind,
  LeadRelation,
  type OutgoingMessage,
  repositories,
  SendingAccountKind,
  type SentFacts,
} from "@huglead/db";
import { limits } from "@huglead/shared/constants";
import {
  chatFactsOf,
  findChatsWith,
  findOwnMessage,
  type MessageInChat,
  sendInChat,
  startChat,
} from "../vendors/unipile-linkedin-chat.js";
import {
  askToConnect,
  findRequestTo,
  type RequestRefusal,
  requestRefusalOf,
} from "../vendors/unipile-linkedin-people.js";
import { readConnection } from "./connections.js";
import { searchFor } from "./message-search.js";
import type { LostMessage, MessageSender, SendingFrom } from "./message-sender.js";
import { beforeSending, NotSentError } from "./refusal.js";

const REQUEST_FACTS: SentFacts = {
  messageId: null,
  sentFrom: null,
  threadId: null,
  unipileMessageId: null,
};

const REQUEST_FAILURES: Readonly<
  Record<Exclude<RequestRefusal, "already_asked">, LeadMessageFailure>
> = {
  asked_recently: LeadMessageFailure.asked_recently,
  limit_reached: LeadMessageFailure.request_limit,
  note_refused: LeadMessageFailure.note_refused,
};

async function personToWrite(
  account: SendingFrom,
  message: OutgoingMessage,
  expected: readonly LeadRelation[],
) {
  return beforeSending(async () => {
    const { personId, read, relation } = await readConnection(account, {
      ...message,
      address: message.sendTo,
    });

    if (personId === null || !expected.includes(relation)) {
      throw new NotSentError(LeadMessageFailure.relation_changed);
    }

    if (!(await repositories.leadMessage.savePerson(message, personId))) {
      throw new NotSentError(LeadMessageFailure.unavailable);
    }

    return { personId, read, relation };
  });
}

/** Resolves to whether it was this call that asked. */
async function askOnce(
  { unipileAccountId }: SendingFrom,
  { personId, read }: Awaited<ReturnType<typeof personToWrite>>,
  note: string,
): Promise<boolean> {
  let hasAsked = true;

  try {
    await askToConnect(unipileAccountId, personId, note);
  } catch (err) {
    const refusal = requestRefusalOf(err);

    if (refusal !== "already_asked") {
      throw refusal === null ? err : new NotSentError(REQUEST_FAILURES[refusal], err);
    }

    hasAsked = false;
  }

  await repositories.leadConnection.saveFound(read, {
    acceptedAt: null,
    personId,
    relation: LeadRelation.requested,
  });

  return hasAsked;
}

export const requestSender: MessageSender = {
  accountKind: SendingAccountKind.linkedin,
  dailyLimit: { count: limits.MAX_CONNECTION_REQUESTS_PER_DAY, name: "request" },
  find: async (account, message) => {
    if (message.personId === null) {
      return null;
    }

    const { personId, relation } = await readConnection(account, {
      ...message,
      address: message.sendTo,
    });
    const isAsked = relation === LeadRelation.requested || relation === LeadRelation.connected;

    return (isAsked && personId === message.personId) ||
      (await findRequestTo(account.unipileAccountId, message.personId)) !== null
      ? REQUEST_FACTS
      : null;
  },
  send: async (account, message) => {
    const person = await personToWrite(account, message, [
      LeadRelation.stranger,
      LeadRelation.requested,
    ]);
    const hasAsked =
      person.relation === LeadRelation.stranger && (await askOnce(account, person, message.text));

    if (!hasAsked && message.text !== "") {
      await repositories.leadMessage.forgetNote(message);
    }

    return REQUEST_FACTS;
  },
};

async function chatsOf(
  { unipileAccountId }: SendingFrom,
  { personId, threadId }: LostMessage,
): Promise<string[]> {
  if (threadId !== null) {
    return [threadId];
  }

  return personId === null ? [] : findChatsWith(unipileAccountId, personId);
}

async function knownFacts(
  account: SendingFrom,
  message: OutgoingMessage,
  { pressedAt, sent }: { pressedAt: Date; sent: MessageInChat },
): Promise<SentFacts> {
  if (sent.messageId !== null) {
    return chatFactsOf(sent);
  }

  const { text } = message;
  let found: SentFacts | null;

  try {
    const search = await searchFor(message, account, { since: pressedAt, until: pressedAt });
    found = await findOwnMessage(account.unipileAccountId, sent.chatId, { ...search, text });
  } catch (err) {
    throw new Error("LinkedIn took a message that can't be read back", { cause: err });
  }

  if (found === null) {
    throw new Error("LinkedIn shows no message where one was sent");
  }

  return found;
}

export const directSender: MessageSender = {
  accountKind: SendingAccountKind.linkedin,
  dailyLimit: { count: limits.MAX_FIRST_LINKEDIN_MESSAGES_PER_DAY, name: "direct" },
  find: async (account, message, search) => {
    for (const chatId of await chatsOf(account, message)) {
      const { text } = message;
      const found = await findOwnMessage(account.unipileAccountId, chatId, { ...search, text });

      if (found !== null) {
        return found;
      }
    }

    return null;
  },
  send: async (account, message, repliesTo) => {
    const pressedAt = new Date();
    const { unipileAccountId } = account;
    const { kind, text } = message;
    const chatId = repliesTo?.threadId ?? null;
    const person =
      kind === LeadMessageKind.answer
        ? null
        : await personToWrite(account, message, [LeadRelation.connected]);

    if (chatId !== null) {
      const sent = await sendInChat(unipileAccountId, chatId, text);
      return knownFacts(account, message, { pressedAt, sent });
    }

    if (person === null) {
      throw new NotSentError(LeadMessageFailure.unavailable);
    }

    const sent = await startChat(unipileAccountId, person.personId, text);
    return knownFacts(account, message, { pressedAt, sent });
  },
};
