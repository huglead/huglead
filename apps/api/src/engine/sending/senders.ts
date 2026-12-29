import {
  LeadMessageFailure,
  MessageChannel,
  type OutgoingMessage,
  type ProviderIds,
  SendingAccountKind,
  type SentFacts,
} from "@huglead/db";
import { limits } from "@huglead/shared/constants";
import { linkedinPostId } from "@huglead/shared/utils";
import { findSentEmail, readEmailFacts, sendEmail } from "../vendors/unipile-email.js";
import {
  addComment,
  findOwnComment,
  isPostGone,
  type LinkedinPost,
  readPost,
} from "../vendors/unipile-linkedin.js";
import { failureOf, NotSentError } from "./refusal.js";

type MessageText = Pick<OutgoingMessage, "sendTo" | "subject" | "text">;

export interface MessageSearch {
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
}

export interface MessageSender {
  accountKind: SendingAccountKind;
  complete?: (accountId: string, facts: SentFacts) => Promise<SentFacts | null>;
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
  accountKind: SendingAccountKind.email,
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

async function postAt(accountId: string, address: string): Promise<LinkedinPost> {
  const postId = linkedinPostId(address);

  if (postId === null) {
    throw new Error("A comment needs the address of a LinkedIn post");
  }

  return readPost(accountId, postId);
}

async function openPostId(accountId: string, address: string): Promise<string> {
  let post: LinkedinPost;

  try {
    post = await postAt(accountId, address);
  } catch (err) {
    throw failureOf(err) === null ? new NotSentError(LeadMessageFailure.unavailable, err) : err;
  }

  if (!post.takesComments) {
    throw new NotSentError(LeadMessageFailure.comments_closed);
  }

  return post.id;
}

const commentSender: MessageSender = {
  accountKind: SendingAccountKind.linkedin,
  find: async (accountId, { sendTo, text }, search) => {
    try {
      const { id } = await postAt(accountId, sendTo);
      return await findOwnComment(accountId, id, { ...search, text });
    } catch (err) {
      if (isPostGone(err)) {
        return null;
      }

      throw err;
    }
  },
  firstMessagesPerDay: limits.MAX_COMMENTS_PER_DAY,
  send: async (accountId, { sendTo, text }) => {
    try {
      return await addComment(accountId, await openPostId(accountId, sendTo), text);
    } catch (err) {
      throw isPostGone(err) ? new NotSentError(LeadMessageFailure.post_gone, err) : err;
    }
  },
};

const SENDERS: ReadonlyMap<MessageChannel, MessageSender> = new Map([
  [MessageChannel.email, emailSender],
  [MessageChannel.reply, commentSender],
]);

export function senderOf(channel: MessageChannel): MessageSender {
  const sender = SENDERS.get(channel);

  if (sender === undefined) {
    throw new Error(`Huglead can't send on the channel ${channel}`);
  }

  return sender;
}
