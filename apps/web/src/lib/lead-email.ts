import { httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadConversationMessageDto,
  LeadMessageDto,
  LeadStatus,
  MessageChannel,
  SendingDto,
} from "@huglead/shared/dtos";
import type { SendLeadEmailBody } from "@huglead/shared/validators";
import { ApiError } from "./api-response";
import { sendingFailures, sendingLines } from "./sending-lines";

const SETTLING_POLL_MS = time.FIVE_SECONDS;
const ANSWER_POLL_MS = time.THIRTY_SECONDS;

const CHANGED = "The message changed. Check it and send again.";
const UNCLEAR = "It isn't clear whether this was sent.";

const SENDABLE: ReadonlySet<LeadStatus> = new Set(["contacted", "meeting", "ready", "replied"]);

const NOTHING_SENT: ReadonlySet<number> = new Set([
  httpStatus.BAD_REQUEST,
  httpStatus.UNAUTHORIZED,
  httpStatus.PAYMENT_REQUIRED,
  httpStatus.FORBIDDEN,
  httpStatus.NOT_FOUND,
  httpStatus.CONFLICT,
  httpStatus.TOO_MANY_REQUESTS,
]);

export type LeadEmailAction =
  | { seen: SendLeadEmailBody; type: "send" | "send_again" }
  | { type: "check" | "reconnect" | "sending" | "waiting" };

export interface LeadEmailFacts {
  conversation: LeadConversationDto | undefined;
  isSending: boolean;
  isUnreadable: boolean;
  notice: string | null;
  sending: SendingDto | undefined;
}

export interface LeadEmailView {
  action: LeadEmailAction | null;
  isSent: boolean;
  line: string | null;
  offersConnect: boolean;
  offersMarkSent: boolean;
  offersOpen: boolean;
}

const COPY_ONLY: LeadEmailView = {
  action: null,
  isSent: false,
  line: null,
  offersConnect: false,
  offersMarkSent: false,
  offersOpen: false,
};

const BY_HAND: LeadEmailView = { ...COPY_ONLY, offersMarkSent: true, offersOpen: true };

const RECONNECT: LeadEmailView = {
  ...COPY_ONLY,
  action: { type: "reconnect" },
  line: sendingLines.signedOut,
};

function firstEmailIn(
  conversation: LeadConversationDto | undefined,
): LeadConversationMessageDto | undefined {
  return conversation?.messages.find(
    ({ channel, kind }) => channel === "email" && kind === "first",
  );
}

function seenOf(
  { sendTo, subject, text }: LeadMessageDto,
  first: LeadConversationMessageDto | undefined,
): SendLeadEmailBody | null {
  return sendTo === null || subject === null
    ? null
    : { address: sendTo, after: first?.pressId ?? null, subject, text };
}

function failureLine(
  first: LeadConversationMessageDto | undefined,
  { sendTo, subject, text }: LeadMessageDto,
): string | null {
  return first?.failure &&
    first.sendTo === sendTo &&
    first.subject === subject &&
    first.text === text
    ? sendingFailures[first.failure]
    : null;
}

export function leadEmailView(
  { conversation, isSending, isUnreadable, notice, sending }: LeadEmailFacts,
  message: LeadMessageDto,
  status: LeadStatus,
): LeadEmailView {
  if (sending?.status !== "on" || message.channel !== "email") {
    return BY_HAND;
  }

  const first = firstEmailIn(conversation);

  if (first?.state === "sent") {
    return { ...COPY_ONLY, isSent: true };
  }

  if (message.sent || !SENDABLE.has(status)) {
    return BY_HAND;
  }

  if (first?.state === "unconfirmed") {
    return { ...COPY_ONLY, line: sendingLines.checking };
  }

  if (isSending || first?.state === "sending") {
    return { ...COPY_ONLY, action: { type: "sending" } };
  }

  const mailbox = sending.accounts.find(({ kind }) => kind === "email")?.state;
  const seen = seenOf(message, first);
  const failure = failureLine(first, message);

  if (first?.state === "not_found" || first?.state === "unchecked") {
    if (!first.canCheck) {
      return { ...BY_HAND, line: UNCLEAR };
    }

    if (mailbox === "signed_out") {
      return RECONNECT;
    }

    if (first.state === "unchecked") {
      return { ...COPY_ONLY, action: { type: "check" }, line: sendingLines.unchecked };
    }

    return {
      ...COPY_ONLY,
      action: mailbox === "connected" && seen !== null ? { seen, type: "send_again" } : null,
      line: notice === CHANGED ? notice : (failure ?? sendingLines.notFound),
      offersMarkSent: true,
    };
  }

  if (seen === null) {
    return BY_HAND;
  }

  if (first?.state === "bounced" && first.sendTo === seen.address) {
    return first.failure === "wrong_address"
      ? { ...COPY_ONLY, line: sendingFailures.wrong_address }
      : { ...BY_HAND, line: sendingFailures.came_back };
  }

  if (conversation === undefined && !isUnreadable) {
    return { ...COPY_ONLY, action: mailbox === "connected" ? { type: "waiting" } : null };
  }

  switch (mailbox) {
    case "connected":
      return conversation === undefined
        ? { ...BY_HAND, line: sendingLines.unavailable }
        : { ...COPY_ONLY, action: { seen, type: "send" }, line: notice ?? failure };
    case "signed_out":
      return RECONNECT;
    case "unavailable":
    case "unreachable":
      return { ...BY_HAND, line: sendingLines.unavailable };
    case "connecting":
      return BY_HAND;
    case "not_connected":
    case undefined:
      return { ...BY_HAND, offersConnect: true };
  }
}

export function offersUndo(
  { conversation, sending }: Pick<LeadEmailFacts, "conversation" | "sending">,
  channel?: MessageChannel,
): boolean {
  if (sending?.status !== "on" || (channel !== undefined && channel !== "email")) {
    return true;
  }

  return conversation !== undefined && firstEmailIn(conversation)?.state !== "sent";
}

export function conversationPollMs(conversation: LeadConversationDto | undefined): number | false {
  const states = new Set(conversation?.messages.map(({ state }) => state));

  if (states.has("sending") || states.has("unconfirmed")) {
    return SETTLING_POLL_MS;
  }

  return states.has("sent") || states.has("received") ? ANSWER_POLL_MS : false;
}

export function hasMoved(before: LeadConversationDto, after: LeadConversationDto): boolean {
  const statesOf = ({ messages }: LeadConversationDto) =>
    messages.map(({ channel, state }) => `${channel} ${state}`).join();

  return statesOf(before) !== statesOf(after);
}

export function mayHaveSent(err: unknown): boolean {
  return !(err instanceof ApiError && NOTHING_SENT.has(err.status));
}

export function sendNotice(err: Error | null): string | null {
  if (err === null) {
    return null;
  }

  return err instanceof ApiError && err.status === httpStatus.CONFLICT
    ? CHANGED
    : sendingLines.unavailable;
}

type Press = Pick<
  LeadConversationMessageDto,
  "channel" | "kind" | "pressId" | "sendTo" | "subject" | "text"
>;

export function unconfirmedMessage(press: Press): LeadConversationMessageDto {
  return {
    ...press,
    attachmentCount: 0,
    canCheck: false,
    direction: "outgoing",
    failure: null,
    id: crypto.randomUUID(),
    isAutomatic: false,
    occurredAt: new Date().toISOString(),
    sentFrom: null,
    state: "unconfirmed",
  };
}

export function withUnconfirmedEmail(
  conversation: LeadConversationDto | undefined,
  { address, after, subject, text }: SendLeadEmailBody,
): LeadConversationDto {
  const first = firstEmailIn(conversation);

  return {
    answering: conversation?.answering ?? [],
    messages: [
      unconfirmedMessage({
        channel: "email",
        kind: "first",
        pressId: after ?? crypto.randomUUID(),
        sendTo: address,
        subject,
        text,
      }),
      ...(conversation?.messages.filter((message) => message !== first) ?? []),
    ],
  };
}
