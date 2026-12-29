import {
  type LeadMessage,
  LeadMessageFailure,
  LeadMessageKind,
  type MessageChannel,
  repositories,
  SendingAccountKind,
} from "@huglead/db";
import { limits } from "@huglead/shared/constants";
import { linkedinPostId } from "@huglead/shared/utils";
import { findSentEmail, readEmailFacts, sendEmail } from "../vendors/unipile-email.js";
import {
  addComment,
  findOwnComment,
  type LinkedinPost,
  readPost,
} from "../vendors/unipile-linkedin.js";
import { isGoneAtProvider } from "../vendors/unipile.js";
import { directSender, requestSender } from "./linkedin-senders.js";
import type { MessageSender } from "./message-sender.js";
import { beforeSending, NotSentError } from "./refusal.js";

const PROVIDERS_KEEPING_SENT_MAIL: ReadonlySet<string | null> = new Set(["google", "outlook"]);

const emailSender: MessageSender = {
  accountKind: SendingAccountKind.email,
  complete: async ({ unipileAccountId }, { messageId, unipileMessageId }) => {
    if (unipileMessageId === null) {
      return null;
    }

    const known = await readEmailFacts(unipileAccountId, unipileMessageId);
    return { ...known, messageId: messageId ?? known.messageId };
  },
  dailyLimit: { count: limits.MAX_FIRST_EMAILS_PER_DAY, name: "email" },
  find: async (account, { sendTo, subject }, search) => {
    const { id, keepsSentMail, provider, unipileAccountId } = account;
    const isKept = keepsSentMail || PROVIDERS_KEEPING_SENT_MAIL.has(provider);
    const found = await findSentEmail(unipileAccountId, {
      ...search,
      sendTo,
      subject: subject ?? "",
    });

    if (found === null && !isKept) {
      throw new Error("This mailbox may keep no copies of what it sends");
    }

    if (found !== null && !isKept) {
      await repositories.sendingAccount.markKeepsSentMail(id);
    }

    return found;
  },
  send: async ({ unipileAccountId }, { sendTo, subject, text }, repliesTo) =>
    sendEmail(unipileAccountId, {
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

async function postIdUnlessGone(accountId: string, address: string): Promise<string | null> {
  try {
    return (await postAt(accountId, address)).id;
  } catch (err) {
    if (isGoneAtProvider(err)) {
      return null;
    }

    throw err;
  }
}

async function openPostId(accountId: string, address: string): Promise<string> {
  const post = await beforeSending(async () => postAt(accountId, address));

  if (!post.takesComments) {
    throw new NotSentError(LeadMessageFailure.comments_closed);
  }

  return post.id;
}

const commentSender: MessageSender = {
  accountKind: SendingAccountKind.linkedin,
  dailyLimit: { count: limits.MAX_COMMENTS_PER_DAY, name: "reply" },
  find: async ({ unipileAccountId }, { sendTo, text }, search) => {
    const postId = await postIdUnlessGone(unipileAccountId, sendTo);
    return postId === null ? null : findOwnComment(unipileAccountId, postId, { ...search, text });
  },
  send: async ({ unipileAccountId }, { sendTo, text }) => {
    try {
      return await addComment(unipileAccountId, await openPostId(unipileAccountId, sendTo), text);
    } catch (err) {
      throw isGoneAtProvider(err) ? new NotSentError(LeadMessageFailure.post_gone, err) : err;
    }
  },
};

const SENDERS: Readonly<Record<MessageChannel, MessageSender>> = {
  direct: directSender,
  email: emailSender,
  reply: commentSender,
};

export function senderOf({ channel, kind }: Pick<LeadMessage, "channel" | "kind">): MessageSender {
  return kind === LeadMessageKind.request ? requestSender : SENDERS[channel];
}
