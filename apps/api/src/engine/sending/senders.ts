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
import type { MessageSender, SendingFrom } from "./message-sender.js";
import { beforeSending, NotSentError } from "./refusal.js";

const KNOWN_MAIL_PROVIDERS: ReadonlySet<string | null> = new Set(["google", "outlook"]);

function isKeepingSentMail({
  keepsSentMail,
  provider,
}: Pick<SendingFrom, "keepsSentMail" | "provider">): boolean {
  return keepsSentMail || KNOWN_MAIL_PROVIDERS.has(provider);
}

const emailSender: MessageSender = {
  accountKind: SendingAccountKind.email,
  complete: async (account, { messageId, unipileMessageId }) => {
    if (unipileMessageId === null) {
      return null;
    }

    const known = await readEmailFacts(account.unipileAccountId, unipileMessageId);

    if (!isKeepingSentMail(account)) {
      await repositories.sendingAccount.markKeepsSentMail(account.id);
    }

    return { ...known, messageId: messageId ?? known.messageId };
  },
  dailyLimit: { count: limits.MAX_FIRST_EMAILS_PER_DAY, name: "email" },
  find: async (account, { kind, sendTo, subject, text }, { otherTexts, ...search }) => {
    const found = await findSentEmail(account.unipileAccountId, {
      ...search,
      isListedByDate: KNOWN_MAIL_PROVIDERS.has(account.provider),
      sendTo,
      subject: subject ?? "",
      wanted: kind === LeadMessageKind.first ? null : { otherTexts, text },
    });

    if (found === null && !isKeepingSentMail(account)) {
      throw new Error("This mailbox may keep no copies of what it sends");
    }

    return found;
  },
  send: async ({ unipileAccountId }, { html = null, sendTo, subject, text }, repliesTo) =>
    sendEmail(unipileAccountId, {
      html,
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
    const { id: postId } = await postAt(unipileAccountId, sendTo);
    return findOwnComment(unipileAccountId, postId, { ...search, text });
  },
  send: async ({ unipileAccountId }, { sendTo, text }, _repliesTo, isThereAlready) => {
    try {
      const postId = await openPostId(unipileAccountId, sendTo);

      return (await isThereAlready()) ? null : await addComment(unipileAccountId, postId, text);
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
