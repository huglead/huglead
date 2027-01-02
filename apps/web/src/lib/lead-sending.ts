import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadConversationDto,
  LeadConversationMessageDto,
  LeadMessageDto,
  LeadStatus,
  MessageChannel,
  SendingAccountKind,
  SendingDto,
} from "@huglead/shared/dtos";
import {
  isSameLinkedinPost,
  linkedinMember,
  linkedinPostId,
  mayPostComment,
} from "@huglead/shared/utils";
import type {
  PostLeadCommentBody,
  RequestLeadConnectionBody,
  SendLeadEmailBody,
  SendLeadMessageBody,
} from "@huglead/shared/validators";
import { ApiError } from "./api-response";
import {
  connectionLines,
  sendingFailures,
  sendingLines,
  SEQUENCE_IS_SENDING,
  type SendingPress,
} from "./sending-lines";

const SETTLING_POLL_MS = time.FIVE_SECONDS;
const ANSWER_POLL_MS = time.THIRTY_SECONDS;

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

export const sendingAccountKinds: Readonly<Record<MessageChannel, SendingAccountKind>> = {
  direct: "linkedin",
  email: "email",
  reply: "linkedin",
};

export type SeenMessage =
  | { channel: "direct"; seen: SendLeadMessageBody }
  | { channel: "email"; seen: SendLeadEmailBody }
  | { channel: "reply"; seen: PostLeadCommentBody };

interface SeenProfile {
  channel: "request";
  seen: RequestLeadConnectionBody;
}

export type LeadSendingAction =
  | ((SeenMessage | SeenProfile) & { type: "send" | "send_again" })
  | { channel: MessageChannel; type: "check" | "reconnect" | "sending" | "waiting" };

export interface PressFacts {
  isSending: boolean;
  notice: string | null;
}

export interface LeadSendingFacts {
  conversation: LeadConversationDto | undefined;
  isReadingConnection: boolean;
  isUnreadable: boolean;
  presses: Readonly<Record<SendingPress, PressFacts>>;
  sending: SendingDto | undefined;
}

export interface LeadSendingView {
  action: LeadSendingAction | null;
  connection: "accepted" | "asked" | "requested" | null;
  isSent: boolean;
  line: string | null;
  offersConnect: boolean;
  offersMarkSent: boolean;
  openAt: string | null;
}

const COPY_ONLY: LeadSendingView = {
  action: null,
  connection: null,
  isSent: false,
  line: null,
  offersConnect: false,
  offersMarkSent: false,
  openAt: null,
};

export function firstOn(
  channel: MessageChannel,
  conversation: LeadConversationDto | undefined,
): LeadConversationMessageDto | undefined {
  return conversation?.messages.find(
    (message) => message.channel === channel && message.kind === "first",
  );
}

function seenIn(
  { channel, sendTo, subject, text }: LeadMessageDto,
  first: LeadConversationMessageDto | undefined,
): SeenMessage | null {
  if (sendTo === null) {
    return null;
  }

  const seen = { address: sendTo, after: first?.pressId ?? null, text };

  switch (channel) {
    case "direct":
      return linkedinMember(sendTo) === null ? null : { channel, seen };
    case "email":
      return subject === null ? null : { channel, seen: { ...seen, subject } };
    case "reply":
      return mayPostComment(sendTo, text) ? { channel, seen } : null;
  }
}

function isPostClosed(
  first: LeadConversationMessageDto | undefined,
  { sendTo }: LeadMessageDto,
): first is LeadConversationMessageDto & { failure: "comments_closed" | "post_gone" } {
  return (
    (first?.failure === "comments_closed" || first?.failure === "post_gone") &&
    first.sendTo === sendTo
  );
}

function mayGoElsewhere(
  { canCheck, sendTo: lastTo, state }: LeadConversationMessageDto,
  { channel, sendTo }: LeadMessageDto,
): boolean {
  return (
    channel === "reply" &&
    state === "unchecked" &&
    canCheck &&
    sendTo !== null &&
    !isSameLinkedinPost(lastTo, sendTo)
  );
}

function failureOf(
  first: LeadConversationMessageDto | undefined,
  { sendTo, subject, text }: LeadMessageDto,
): LeadConversationMessageDto["failure"] {
  return first?.sendTo === sendTo && first.subject === subject && first.text === text
    ? first.failure
    : null;
}

function requestIn(
  conversation: LeadConversationDto | undefined,
): LeadConversationMessageDto | undefined {
  return conversation?.messages.find(({ kind }) => kind === "request");
}

function isUnexplained({ failure, state }: LeadConversationMessageDto): boolean {
  return state === "failed" && failure === null;
}

function hasWritten(
  { messages }: LeadConversationDto,
  on: LeadConversationMessageDto["channel"],
): boolean {
  return messages.some(({ channel, direction }) => channel === on && direction === "incoming");
}

function connectionTo(
  address: string,
  { connection }: LeadConversationDto,
): LeadConversationDto["connection"] {
  return connection?.address === address ? connection : null;
}

function connectingView(
  { isReadingConnection, presses }: LeadSendingFacts,
  conversation: LeadConversationDto,
  address: string,
): LeadSendingView | null {
  const channel = "direct";
  const lines = sendingLines.request;
  const { isSending, notice } = presses.request;
  const relation = connectionTo(address, conversation)?.relation ?? null;
  const last = requestIn(conversation);
  const isOnItsWay = last?.state === "sending" || last?.state === "unconfirmed";
  const request = isOnItsWay || last?.sendTo === address ? last : undefined;
  const state = request?.state;
  const isUnknown = relation === null && (request === undefined || isUnexplained(request));
  const opened = { ...COPY_ONLY, openAt: address };

  if (isReadingConnection) {
    return { ...COPY_ONLY, action: { channel, type: "waiting" } };
  }

  if (relation === "connected" || (isUnknown && !isSending)) {
    return null;
  }

  if (request?.state === "unconfirmed") {
    return { ...opened, line: lines.checking, openAt: request.sendTo };
  }

  if (isSending || state === "sending") {
    return { ...COPY_ONLY, action: { channel, type: "sending" } };
  }

  if (relation === "requested" || state === "sent") {
    return { ...opened, connection: "requested" };
  }

  if (state === "unchecked") {
    return { ...opened, action: { channel, type: "check" }, line: lines.unchecked };
  }

  if (relation === "asked") {
    return { ...opened, connection: "asked", line: connectionLines.asked };
  }

  if (relation === "unreachable") {
    return { ...opened, offersMarkSent: true };
  }

  const seen = { address, after: last?.pressId ?? null };
  const failure = request?.failure ? sendingFailures.request[request.failure] : null;

  return state === "not_found"
    ? {
        ...opened,
        action: { channel: "request", seen, type: "send_again" },
        line: notice === lines.changed ? notice : (failure ?? lines.notFound),
      }
    : {
        ...COPY_ONLY,
        action: { channel: "request", seen, type: "send" },
        line: notice ?? failure,
      };
}

function accountOf(sending: SendingDto | undefined, wanted: SendingAccountKind) {
  return sending?.status === "on"
    ? sending.accounts.find(({ kind }) => kind === wanted)
    : undefined;
}

export function readsConnection(
  { conversation, sending }: Pick<LeadSendingFacts, "conversation" | "sending">,
  { channel, sendTo, sent }: LeadMessageDto,
  status: LeadStatus,
): boolean {
  const first = firstOn(channel, conversation);

  return (
    channel === "direct" &&
    sendTo !== null &&
    linkedinMember(sendTo) !== null &&
    !sent &&
    SENDABLE.has(status) &&
    accountOf(sending, "linkedin")?.state === "connected" &&
    conversation !== undefined &&
    !hasWritten(conversation, channel) &&
    (first === undefined || first.state === "failed")
  );
}

export function leadSendingView(
  facts: LeadSendingFacts,
  message: LeadMessageDto,
  status: LeadStatus,
): LeadSendingView {
  const { conversation, isUnreadable, presses, sending } = facts;
  const { channel, sendTo } = message;
  const byHand = { ...COPY_ONLY, offersMarkSent: true, openAt: sendTo };

  if (sending?.status !== "on") {
    return byHand;
  }

  const first = firstOn(channel, conversation);
  const lines = sendingLines[channel];
  const { isSending, notice } = presses[channel];
  const pressed = {
    ...COPY_ONLY,
    openAt: channel !== "email" && first !== undefined ? first.sendTo : null,
  };

  if (first?.state === "sent") {
    return { ...pressed, isSent: true, line: lines.sent };
  }

  if (message.sent || !SENDABLE.has(status)) {
    return byHand;
  }

  if (first?.state === "unconfirmed") {
    return { ...pressed, line: lines.checking };
  }

  if (isSending || first?.state === "sending") {
    return { ...COPY_ONLY, action: { channel, type: "sending" } };
  }

  if (isPostClosed(first, message)) {
    return { ...byHand, line: sendingFailures[channel][first.failure] };
  }

  const account = accountOf(sending, sendingAccountKinds[channel])?.state;
  const reconnect = { action: { channel, type: "reconnect" }, line: lines.signedOut } as const;
  const seen = seenIn(message, first);
  const failure = failureOf(first, message);
  const failed = failure === null ? null : sendingFailures[channel][failure];

  if (
    (first?.state === "not_found" || first?.state === "unchecked") &&
    !mayGoElsewhere(first, message)
  ) {
    if (!first.canCheck) {
      return { ...byHand, line: lines.unclear, openAt: pressed.openAt ?? sendTo };
    }

    if (account === "signed_out") {
      return { ...pressed, ...reconnect };
    }

    if (first.state === "unchecked") {
      return {
        ...pressed,
        action: { channel, type: "check" },
        line: lines.unchecked,
        offersMarkSent: true,
      };
    }

    return {
      ...pressed,
      action: account === "connected" && seen !== null ? { ...seen, type: "send_again" } : null,
      line: notice === lines.changed ? notice : (failed ?? lines.notFound),
      offersMarkSent: true,
    };
  }

  if (seen === null) {
    return byHand;
  }

  if (first?.state === "bounced" && first.sendTo === sendTo) {
    return first.failure === "wrong_address"
      ? { ...COPY_ONLY, line: sendingFailures[channel].wrong_address }
      : { ...byHand, line: sendingFailures[channel].came_back };
  }

  if (conversation === undefined && !isUnreadable) {
    return {
      ...COPY_ONLY,
      action: account === "connected" ? { channel, type: "waiting" } : null,
    };
  }

  if (
    seen.channel === "direct" &&
    conversation !== undefined &&
    hasWritten(conversation, channel)
  ) {
    return { ...COPY_ONLY, openAt: seen.seen.address };
  }

  switch (account) {
    case "connected": {
      if (conversation === undefined) {
        return { ...byHand, line: lines.unavailable };
      }

      const { address } = seen.seen;
      const isDirect = channel === "direct";
      const connecting = isDirect ? connectingView(facts, conversation, address) : null;

      if (connecting !== null) {
        return connecting;
      }

      const isAccepted = isDirect && connectionTo(address, conversation)?.isAccepted === true;
      const isLeftToHand = channel !== "email" && failed !== null;

      return {
        ...(isLeftToHand ? byHand : COPY_ONLY),
        action: { ...seen, type: "send" },
        connection: isAccepted ? "accepted" : null,
        line: notice ?? failed,
      };
    }
    case "signed_out":
      return { ...COPY_ONLY, ...reconnect };
    case "unavailable":
    case "unreachable":
      return { ...byHand, line: lines.unavailable };
    case "connecting":
      return byHand;
    case "not_connected":
    case undefined:
      return { ...byHand, offersConnect: true, openAt: null };
  }
}

interface EmailEnds {
  from: string | null;
  to: string | null;
}

export function emailEndsOf(
  { conversation, sending }: Pick<LeadSendingFacts, "conversation" | "sending">,
  { sendTo }: Pick<LeadMessageDto, "sendTo">,
  isSent: boolean,
): EmailEnds {
  if (isSent) {
    const first = firstOn("email", conversation);
    return { from: null, to: first?.state === "sent" ? first.sendTo : sendTo };
  }

  const mailbox = accountOf(sending, "email");
  return { from: mailbox?.state === "connected" ? mailbox.name : null, to: sendTo };
}

type MarkedMessage = Pick<LeadMessageDto, "channel" | "sendTo">;

function maySendHere({ channel, sendTo }: MarkedMessage): boolean {
  switch (channel) {
    case "direct":
      return sendTo !== null && linkedinMember(sendTo) !== null;
    case "email":
      return true;
    case "reply":
      return sendTo === null || linkedinPostId(sendTo) !== null;
  }
}

export function offersUndo(
  { conversation, sending }: Pick<LeadSendingFacts, "conversation" | "sending">,
  marked?: MarkedMessage,
): boolean {
  if (sending?.status !== "on") {
    return true;
  }

  if (conversation === undefined) {
    return marked !== undefined && !maySendHere(marked);
  }

  return !conversation.messages.some(
    ({ channel, kind, state }) =>
      (kind === "first" || kind === "step") &&
      state === "sent" &&
      (marked === undefined || channel === marked.channel),
  );
}

export function conversationPollMs(conversation: LeadConversationDto | undefined): number | false {
  const messages = conversation?.messages ?? [];

  if (messages.some(({ state }) => state === "sending" || state === "unconfirmed")) {
    return SETTLING_POLL_MS;
  }

  const mayBeAnswered = messages.some(
    ({ channel, state }) => channel !== "reply" && (state === "sent" || state === "received"),
  );

  return mayBeAnswered ? ANSWER_POLL_MS : false;
}

export function hasMoved(before: LeadConversationDto, after: LeadConversationDto): boolean {
  const statesOf = ({ connection, messages }: LeadConversationDto) =>
    [
      `accepted ${String(connection?.isAccepted ?? false)}`,
      ...messages.map(({ channel, kind, state }) => `${channel} ${kind} ${state}`),
    ].join();

  return statesOf(before) !== statesOf(after);
}

export function mayHaveSent(err: unknown): boolean {
  return !(err instanceof ApiError && NOTHING_SENT.has(err.status));
}

export function sendNotice(err: Error | null, press: SendingPress): string | null {
  if (err === null) {
    return null;
  }

  const { changed, unavailable } = sendingLines[press];

  if (!(err instanceof ApiError) || err.status !== httpStatus.CONFLICT) {
    return unavailable;
  }

  return err.message === errors.SEQUENCE_SENDING ? SEQUENCE_IS_SENDING : changed;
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

function withUnconfirmed(
  conversation: LeadConversationDto | undefined,
  replaced: LeadConversationMessageDto | undefined,
  press: Press,
): LeadConversationDto {
  const { answering = [], connection = null, messages = [] } = conversation ?? {};

  return {
    answering,
    connection,
    messages: [unconfirmedMessage(press), ...messages.filter((message) => message !== replaced)],
  };
}

export function withUnconfirmedFirst(
  conversation: LeadConversationDto | undefined,
  { channel, seen }: SeenMessage,
): LeadConversationDto {
  return withUnconfirmed(conversation, firstOn(channel, conversation), {
    channel,
    kind: "first",
    pressId: seen.after ?? crypto.randomUUID(),
    sendTo: seen.address,
    subject: "subject" in seen ? seen.subject : null,
    text: seen.text,
  });
}

export function withUnconfirmedRequest(
  conversation: LeadConversationDto | undefined,
  { address, after }: RequestLeadConnectionBody,
): LeadConversationDto {
  return withUnconfirmed(conversation, requestIn(conversation), {
    channel: "direct",
    kind: "request",
    pressId: after ?? crypto.randomUUID(),
    sendTo: address,
    subject: null,
    text: "",
  });
}
