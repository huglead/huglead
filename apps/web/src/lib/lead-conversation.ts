import type {
  LeadAnsweringDto,
  LeadConversationDto,
  LeadConversationMessageDto,
  MessageChannel,
  SendingAccountState,
} from "@huglead/shared/dtos";
import type { AnswerLeadBody } from "@huglead/shared/validators";
import {
  type LeadSendingFacts,
  type PressFacts,
  sendingAccountKinds,
  unconfirmedMessage,
} from "./lead-sending";
import { sendingFailures, sendingLines } from "./sending-lines";

const DISCONNECTED = "This conversation started from an account that isn't connected any more.";
const NO_TEXT = "This email has no text.";

const NOTHING_SAID: LeadConversationDto = { answering: [], connection: null, messages: [] };

type Message = LeadConversationMessageDto;

const SETTLED: ReadonlySet<Message["state"]> = new Set(["bounced", "received", "sent"]);
const FIRST_NAME = /^\p{L}[\p{L}\p{M}'’-]{2,}$/u;

export type AnswerChannel = Exclude<MessageChannel, "reply">;

export interface AnswerDraft {
  sentBefore: number;
  text: string;
}

export type AnswerAction =
  | { answer: AnswerLeadBody; type: "send" | "send_again" }
  | { pressId: string; type: "check" }
  | { type: "reconnect" | "sending" | "waiting" };

export interface AnswerBox {
  action: AnswerAction | null;
  channel: MessageChannel;
  isLocked: boolean;
  line: string | null;
  recipient: string | null;
  text: string;
}

export interface ConversationEntry {
  id: string;
  isFromLead: boolean;
  note: string | null;
  occurredAt: string;
  text: string;
  title: string;
}

export interface ConversationView {
  box: AnswerBox | null;
  entries: ConversationEntry[];
  note: string | null;
}

export interface ConversationFacts
  extends PressFacts, Pick<LeadSendingFacts, "conversation" | "sending"> {
  draft: AnswerDraft | null;
}

interface Conversation {
  answering: LeadAnsweringDto | undefined;
  channel: MessageChannel;
  leadAddress: string | undefined;
  leadName: string;
}

interface AnswerFacts {
  account: SendingAccountState | undefined;
  channel: MessageChannel;
  isSending: boolean;
  lastMessageId: string;
  leadAddress: string | undefined;
  messages: readonly Message[];
  notice: string | null;
  sendTo: string;
  written: string | null;
}

function isOurAnswer({ direction, kind }: Message): boolean {
  return kind === "answer" && direction === "outgoing";
}

function isFromSequence({ direction, kind, state }: Message): boolean {
  return kind === "step" && direction === "outgoing" && SETTLED.has(state);
}

function isAttempt(message: Message): boolean {
  return isOurAnswer(message) && !SETTLED.has(message.state);
}

function isSameAddress(one: string, other: string | null | undefined): boolean {
  return one.toLowerCase() === other?.toLowerCase();
}

export function firstNameOf(name: string): string {
  const [first = ""] = name.trim().split(/\s+/u);
  return FIRST_NAME.test(first) ? first : name;
}

function titleOf(
  message: Message,
  { answering, channel, leadAddress, leadName }: Conversation,
): string {
  if (isFromSequence(message)) {
    return channel === "direct" ? "Message sent" : "Email sent";
  }

  if (message.direction === "outgoing") {
    switch (answering?.by) {
      case "caller":
        return "You replied";
      case "teammate":
        return `${answering.name} replied`;
      case "nobody":
      case undefined:
        return "Reply sent";
    }
  }

  if (message.isAutomatic) {
    return "Automatic reply";
  }

  return channel === "direct" ||
    message.sentFrom === null ||
    isSameAddress(message.sentFrom, leadAddress)
    ? `${firstNameOf(leadName)} replied`
    : `${message.sentFrom} replied`;
}

function leftOut(attachmentCount: number, { channel, leadName }: Conversation): string {
  const isOne = attachmentCount < 2;

  if (channel === "direct") {
    return `${firstNameOf(leadName)} sent ${isOne ? "a file" : `${String(attachmentCount)} files`}.`;
  }

  return attachmentCount === 0
    ? NO_TEXT
    : `${String(attachmentCount)} ${isOne ? "attachment" : "attachments"}.`;
}

function noteOf(
  { attachmentCount, direction, failure, state, text }: Message,
  context: Conversation,
): string | null {
  const { answering, channel } = context;

  if (direction === "outgoing") {
    return state === "bounced" ? sendingFailures[channel][failure ?? "came_back"] : null;
  }

  if (attachmentCount === 0 && text !== "") {
    return null;
  }

  const left = leftOut(attachmentCount, context);
  const place = channel === "direct" ? "LinkedIn" : "your mailbox";

  return answering?.by === "teammate"
    ? left
    : `${left} Open ${place} to see ${attachmentCount < 2 ? "it" : "them"}.`;
}

function timesSent(text: string, messages: readonly Message[]): number {
  return messages.filter(
    (message) => isOurAnswer(message) && !isAttempt(message) && message.text === text.trim(),
  ).length;
}

export function draftOf(
  text: string,
  conversation: LeadConversationDto | undefined,
  channel: MessageChannel,
): AnswerDraft {
  return { sentBefore: timesSent(text, messagesOn(channel, conversation)), text };
}

function unsentText(draft: AnswerDraft | null, messages: readonly Message[]): string | null {
  return draft === null || timesSent(draft.text, messages) > draft.sentBefore ? null : draft.text;
}

function answerBox({
  account,
  channel,
  isSending,
  lastMessageId,
  leadAddress,
  messages,
  notice,
  sendTo,
  written,
}: AnswerFacts): AnswerBox {
  const attempt = messages.findLast(isAttempt);
  const state = attempt?.state;
  const isUnsure = state === "sending" || state === "unconfirmed" || state === "unchecked";
  const lines = sendingLines[channel];
  const isToLead = channel === "direct" || isSameAddress(sendTo, leadAddress);
  const box = {
    action: null,
    channel,
    isLocked: isSending || isUnsure,
    line: null,
    recipient: isToLead ? null : sendTo,
    text: (isUnsure ? null : written) ?? attempt?.text ?? "",
  };

  if (state === "unconfirmed") {
    return { ...box, line: lines.checking };
  }

  if (isSending || state === "sending") {
    return { ...box, action: { type: "sending" } };
  }

  if (account === "signed_out") {
    return { ...box, action: { type: "reconnect" }, line: lines.signedOut };
  }

  if (attempt?.state === "unchecked") {
    const { pressId } = attempt;
    return { ...box, action: { pressId, type: "check" }, line: lines.unchecked };
  }

  if (account !== "connected") {
    return { ...box, line: lines.unavailable };
  }

  const text = box.text.trim();
  const failure =
    attempt?.failure && attempt.text === text ? sendingFailures[channel][attempt.failure] : null;
  const answer = { lastMessageId, sentBefore: timesSent(text, messages), text };
  const isMissing = state === "not_found";

  return {
    ...box,
    action: text === "" ? { type: "waiting" } : { answer, type: isMissing ? "send_again" : "send" },
    line: isMissing ? (failure ?? lines.notFound) : (notice ?? failure),
  };
}

function isIncoming({ direction }: Message): boolean {
  return direction === "incoming";
}

function messagesOn(
  channel: MessageChannel,
  { messages }: LeadConversationDto = NOTHING_SAID,
): Message[] {
  return messages.filter((message) => message.channel === channel);
}

export function isAnswered(
  conversation: LeadConversationDto | undefined,
  channel: MessageChannel,
): boolean {
  return messagesOn(channel, conversation).some(isIncoming);
}

export function isBeingChecked(
  conversation: LeadConversationDto | undefined,
  channel: MessageChannel,
): boolean {
  return messagesOn(channel, conversation).some(({ state }) => state === "unconfirmed");
}

export function preferredChannel(
  conversation: LeadConversationDto | undefined,
): MessageChannel | null {
  const answered = conversation?.messages.findLast(isIncoming)?.channel;
  return answered ?? (conversation?.connection?.isAccepted ? "direct" : null);
}

export function conversationView(
  facts: ConversationFacts,
  channel: MessageChannel,
  leadName: string,
): ConversationView | null {
  const { conversation = NOTHING_SAID, isSending, notice, sending } = facts;
  const messages = messagesOn(channel, conversation);
  const last = messages.at(-1);
  const isShown = messages.some((message) => isIncoming(message) || isFromSequence(message));

  if (sending?.status !== "on" || last === undefined || !isShown) {
    return null;
  }

  const answering = conversation.answering.find((one) => one.channel === channel);
  const leadAddress = messages.find(({ kind }) => kind === "first" || kind === "step")?.sendTo;
  const context = { answering, channel, leadAddress, leadName };
  const kind = sendingAccountKinds[channel];
  const entries = messages
    .filter(
      (message) => isFromSequence(message) || (message.kind === "answer" && !isAttempt(message)),
    )
    .map((message) => ({
      id: message.id,
      isFromLead: isIncoming(message),
      note: noteOf(message, context),
      occurredAt: message.occurredAt,
      text: message.text,
      title: titleOf(message, context),
    }));
  const view = { box: null, entries, note: null };

  switch (answering?.by) {
    case "caller":
      return {
        ...view,
        box: answerBox({
          account: sending.accounts.find((one) => one.kind === kind)?.state,
          channel,
          isSending,
          lastMessageId: last.id,
          leadAddress,
          messages,
          notice,
          sendTo: answering.sendTo,
          written: unsentText(facts.draft, messages),
        }),
      };
    case "teammate":
      return { ...view, note: `${answering.name} is talking to this lead.` };
    case "nobody":
      return {
        ...view,
        note: `${DISCONNECTED} Answer it ${channel === "direct" ? "on LinkedIn" : "in your mailbox"}.`,
      };
    case undefined:
      return view;
  }
}

export function withUnconfirmedAnswer(
  conversation: LeadConversationDto | undefined,
  { lastMessageId, text }: AnswerLeadBody,
): LeadConversationDto | undefined {
  const channel = conversation?.messages.find(({ id }) => id === lastMessageId)?.channel;
  const answering = conversation?.answering.find((one) => one.channel === channel);

  return conversation === undefined || channel === undefined || answering?.by !== "caller"
    ? conversation
    : {
        ...conversation,
        messages: [
          ...conversation.messages.filter(
            (message) => message.channel !== channel || !isAttempt(message),
          ),
          unconfirmedMessage({
            channel,
            kind: "answer",
            pressId: crypto.randomUUID(),
            sendTo: answering.sendTo,
            subject: null,
            text,
          }),
        ],
      };
}
