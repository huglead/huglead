import type { SentFacts } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { withoutLinks } from "./unipile-linkedin.js";
import {
  accountPath,
  findInList,
  likenessOfText,
  ListedDateSchema,
  type TextSearch,
  UNCACHED,
} from "./unipile-list.js";
import { callUnipile } from "./unipile.js";

const SEND_TIMEOUT_MS = time.THIRTY_SECONDS;
const CHAT_TIMEOUT_MS = 3 * time.ONE_SECOND;
const MESSAGES_PER_PAGE = 20;
const INBOX = "CLASSIC_PRIMARY";
const WITH_ONE_PERSON = "1to1";

const IdSchema = z.string().trim().min(1).max(1000);

const MessageIdSchema = z
  .union([IdSchema, z.array(IdSchema)])
  .nullish()
  .transform((ids) => [ids].flat()[0] ?? null);

const ChatStartedSchema = z.object({
  object: z.literal("ChatStarted"),
  chat_id: IdSchema,
  message_id: MessageIdSchema,
});

const MessageSentSchema = z.object({
  object: z.literal("MessageSent"),
  message_id: MessageIdSchema,
});

const ChatLookupSchema = z.object({ data: z.array(z.object({ chat_id: IdSchema })) });

const ChatSchema = z.object({ type: z.string() });

const ListedMessageSchema = z.object({
  id: IdSchema,
  is_event: z.boolean().nullish(),
  is_sender: z.boolean(),
  text: z.string().nullish(),
  timestamp: ListedDateSchema,
});

export interface OwnMessageSearch extends TextSearch {
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
}

export interface MessageInChat {
  chatId: string;
  messageId: string | null;
}

function chatPath(accountId: string, chatId: string, path = ""): string {
  return accountPath(accountId, `/chats/${encodeURIComponent(chatId)}${path}`);
}

export function chatFactsOf({ chatId, messageId }: MessageInChat): SentFacts {
  return { messageId: null, sentFrom: null, threadId: chatId, unipileMessageId: messageId };
}

export async function startChat(
  accountId: string,
  personId: string,
  text: string,
): Promise<MessageInChat> {
  const { chat_id: chatId, message_id: messageId } = await callUnipile(
    {
      body: { text, users_ids: personId },
      method: "POST",
      operation: "chat_start",
      path: accountPath(accountId, `/inboxes/${INBOX}/chats/send`),
      timeoutMs: SEND_TIMEOUT_MS,
    },
    ChatStartedSchema,
  );

  return { chatId, messageId };
}

export async function sendInChat(
  accountId: string,
  chatId: string,
  text: string,
): Promise<MessageInChat> {
  const { message_id: messageId } = await callUnipile(
    {
      body: { text },
      method: "POST",
      operation: "message_send",
      path: chatPath(accountId, chatId, "/messages/send"),
      timeoutMs: SEND_TIMEOUT_MS,
    },
    MessageSentSchema,
  );

  return { chatId, messageId };
}

export async function findChatsWith(accountId: string, personId: string): Promise<string[]> {
  const { data } = await callUnipile(
    {
      headers: UNCACHED,
      method: "GET",
      operation: "user_chat",
      path: accountPath(accountId, `/users/${encodeURIComponent(personId)}/chat`),
    },
    ChatLookupSchema,
  );

  if (data.length === 0) {
    throw new Error("Unipile knows no chat to look in");
  }

  return data.map(({ chat_id: chatId }) => chatId);
}

export async function isWithOnePerson(accountId: string, chatId: string): Promise<boolean> {
  const { type } = await callUnipile(
    {
      method: "GET",
      operation: "chat",
      path: chatPath(accountId, chatId),
      timeoutMs: CHAT_TIMEOUT_MS,
    },
    ChatSchema,
  );

  return type === WITH_ONE_PERSON;
}

export async function findOwnMessage(
  accountId: string,
  chatId: string,
  { isTaken, since, ...wanted }: OwnMessageSearch,
): Promise<SentFacts | null> {
  const isTooOld = ({ timestamp }: z.infer<typeof ListedMessageSchema>) => timestamp <= since;
  const factsOf = ({ id }: z.infer<typeof ListedMessageSchema>) =>
    chatFactsOf({ chatId, messageId: id });

  const message = await findInList(
    {
      isTooOld,
      itemSchema: ListedMessageSchema,
      itemsPerPage: MESSAGES_PER_PAGE,
      operation: "chat_messages",
      path: chatPath(accountId, chatId, "/messages"),
    },
    async (listed) => {
      if (
        !listed.is_sender ||
        listed.is_event === true ||
        isTooOld(listed) ||
        (await isTaken(factsOf(listed)))
      ) {
        return "other";
      }

      return likenessOfText(listed.text ?? "", wanted, withoutLinks);
    },
  );

  return message === null ? null : factsOf(message);
}
