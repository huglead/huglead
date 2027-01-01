import { limits } from "@huglead/shared/constants";
import type {
  LeadConversationMessageDto,
  MessageChannel,
  SendingAccountKind,
} from "@huglead/shared/dtos";

export type SendingPress = MessageChannel | "request";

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

const linkedinSignedOut = "Your LinkedIn is signed out.";
const messageChanged = "The message changed. Check it and send again.";

export const SEQUENCE_IS_SENDING =
  "Huglead is sending to this lead right now. Try again in a minute.";

export const connectionLines = {
  asked: "They asked to connect. Accept it on LinkedIn first.",
};

interface ConnectPrompt {
  action: string;
  text: string;
  title: string;
}

export const connectPrompts: Readonly<Record<SendingAccountKind, ConnectPrompt>> = {
  email: {
    action: "Connect email",
    text: "Connect it to send emails from Huglead.",
    title: "Your email isn't connected",
  },
  linkedin: {
    action: "Connect LinkedIn",
    text: "Connect it to send from Huglead.",
    title: "Your LinkedIn isn't connected",
  },
};

export const sendingLines: Readonly<Record<SendingPress, SendingLines>> = {
  direct: {
    ...lines,
    changed: messageChanged,
    notFound: "We couldn't find it in your LinkedIn chat. Check there before you send it again.",
    sent: null,
    signedOut: linkedinSignedOut,
    unchecked: "We couldn't check your LinkedIn messages.",
  },
  email: {
    ...lines,
    changed: messageChanged,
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
    signedOut: linkedinSignedOut,
    unchecked: "We couldn't check the comments on this post.",
  },
  request: {
    ...lines,
    changed: "The profile changed. Check it and send again.",
    notFound: "We couldn't find this request on LinkedIn. Check there before you send it again.",
    sent: null,
    signedOut: linkedinSignedOut,
    unchecked: "We couldn't check your requests on LinkedIn.",
  },
};

const failures = {
  asked_recently: "LinkedIn doesn't allow another request to this person for 3 weeks.",
  came_back: "This email came back.",
  comments_closed: "Comments are closed on this post.",
  post_gone: "This post is gone.",
  request_limit: "LinkedIn's limit for connection requests is reached. Try again in a few days.",
  unavailable: lines.unavailable,
  wrong_address: "This address doesn't work.",
};

function limitLine(done: string): string {
  return `You've ${done} in the last 24 hours. Try again later.`;
}

export const sendingFailures: Readonly<Record<SendingPress, Readonly<Record<Failure, string>>>> = {
  direct: {
    ...failures,
    limit_reached: limitLine(
      `sent ${String(limits.MAX_FIRST_LINKEDIN_MESSAGES_PER_DAY)} LinkedIn messages`,
    ),
    refused: "LinkedIn refused this message.",
  },
  email: {
    ...failures,
    limit_reached: limitLine(`sent ${String(limits.MAX_FIRST_EMAILS_PER_DAY)} emails`),
    refused: "Your mail provider refused this email.",
  },
  reply: {
    ...failures,
    limit_reached: limitLine(`posted ${String(limits.MAX_COMMENTS_PER_DAY)} comments`),
    refused: "LinkedIn refused this comment.",
  },
  request: {
    ...failures,
    limit_reached: limitLine(
      `sent ${String(limits.MAX_CONNECTION_REQUESTS_PER_DAY)} connection requests`,
    ),
    refused: "LinkedIn refused this request.",
  },
};
