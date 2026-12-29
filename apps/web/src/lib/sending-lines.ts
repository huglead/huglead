import { limits } from "@huglead/shared/constants";
import type { LeadConversationMessageDto, MessageChannel } from "@huglead/shared/dtos";

export type SendingChannel = Extract<MessageChannel, "email" | "reply">;

type Failure = NonNullable<LeadConversationMessageDto["failure"]>;

interface SendingLines {
  changed: string;
  checking: string;
  notFound: string;
  sent: string | null;
  signedOut: string;
  unavailable: string;
  unchecked: string;
  unclear: string;
}

const lines = {
  checking: "Checking whether it was sent…",
  unavailable: "Sending isn't available right now.",
  unclear: "It isn't clear whether this was sent.",
};

export const sendingLines: Readonly<Record<SendingChannel, SendingLines>> = {
  email: {
    ...lines,
    changed: "The message changed. Check it and send again.",
    notFound: "We couldn't find it in your sent mail. Check there before you send it again.",
    sent: null,
    signedOut: "Your mailbox is signed out.",
    unchecked: "We couldn't check your sent mail.",
  },
  reply: {
    ...lines,
    changed: "The message changed. Check it and post again.",
    notFound: "We couldn't find it under the post. Check there before you post it again.",
    sent: "Answers to comments show on LinkedIn, not here.",
    signedOut: "Your LinkedIn is signed out.",
    unchecked: "We couldn't check the comments on this post.",
  },
};

const failures = {
  came_back: "This email came back.",
  comments_closed: "Comments are closed on this post.",
  post_gone: "This post is gone.",
  unavailable: lines.unavailable,
  wrong_address: "This address doesn't work.",
};

export const sendingFailures: Readonly<Record<SendingChannel, Readonly<Record<Failure, string>>>> =
  {
    email: {
      ...failures,
      limit_reached: `You've sent ${String(limits.MAX_FIRST_EMAILS_PER_DAY)} emails in the last 24 hours. Try again later.`,
      refused: "Your mail provider refused this email.",
    },
    reply: {
      ...failures,
      limit_reached: `You've posted ${String(limits.MAX_COMMENTS_PER_DAY)} comments in the last 24 hours. Try again later.`,
      refused: "LinkedIn refused this comment.",
    },
  };
