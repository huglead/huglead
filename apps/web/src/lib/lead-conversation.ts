import type {
  LeadAnsweringDto,
  LeadConversationDto,
  LeadConversationMessageDto,
  MessageChannel,
  SendingAccountState,
} from "@huglead/shared/dtos";
import type { AnswerLeadBody } from "@huglead/shared/validators";
import { type LeadSendingFacts, type PressFacts, unconfirmedMessage } from "./lead-sending";
import { sendingFailures, sendingLines } from "./sending-lines";

const DISCONNECTED =
  "This conversation started from an account that isn't connected any more. Answer it in your mailbox.";
const NO_TEXT = "This email has no text.";

const NOTHING_SAID: LeadConversationDto = { answering: [], messages: [] };

type Message = LeadConversationMessageDto;

const SETTLED: ReadonlySet<Message["state"]> = new Set(["bounced", "received", "sent"]);
const FIRST_NAME = /^\p{L}[\p{L}\p{M}'’-]{2,}$/u;

export interface AnswerDraft {
  sentBefore: number;
  text: string;
}

export type AnswerAction =
  | { answer: AnswerLeadBody; type: "send" | "send_again" }
  | { type: "check" | "reconnect" | "sending" | "waiting" };

export interface AnswerBox {
  action: AnswerAction | null;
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
  leadAddress: string | undefined;
  leadName: string;
}

interface AnswerFacts {
  isSending: boolean;
  lastMessageId: string;
  leadAddress: string | undefined;
  mailbox: SendingAccountState | undefined;
  messages: readonly Message[];
  notice: string | null;
  sendTo: string;
  written: string | null;
}

function isOurAnswer({ direction, kind }: Message): boolean {
  return kind === "answer" && direction === "outgoing";
}

function isAttempt(message: Message): boolean {
  return isOurAnswer(message) && !SETTLED.has(message.state);
}

function isSameAddress(one: string, other: string | null | undefined): boolean {
  return one.toLowerCase() === other?.toLowerCase();
}

function firstNameOf(name: string): string {
  const [first = ""] = name.trim().split(/\s+/u);
  return FIRST_NAME.test(first) ? first : name;
}

function titleOf(message: Message, { answering, leadAddress, leadName }: Conversation): string {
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

  return message.sentFrom === null || isSameAddress(message.sentFrom, leadAddress)
    ? `${firstNameOf(leadName)} replied`
    : `${message.sentFrom} replied`;
}

function noteOf(
  { attachmentCount, direction, failure, state, text }: Message,
  { answering }: Conversation,
): string | null {
  if (direction === "outgoing") {
    return state === "bounced" ? sendingFailures.email[failure ?? "came_back"] : null;
  }

  if (attachmentCount === 0 && text !== "") {
    return null;
  }

  const isOne = attachmentCount < 2;
  const attachments = `${String(attachmentCount)} ${isOne ? "attachment" : "attachments"}.`;
  const left = attachmentCount === 0 ? NO_TEXT : attachments;

  return answering?.by === "teammate"
    ? left
    : `${left} Open your mailbox to see ${isOne ? "it" : "them"}.`;
}

function timesSent(text: string, { messages }: LeadConversationDto = NOTHING_SAID): number {
  return messages.filter(
    (message) => isOurAnswer(message) && !isAttempt(message) && message.text === text.trim(),
  ).length;
}

export function draftOf(text: string, conversation: LeadConversationDto | undefined): AnswerDraft {
  return { sentBefore: timesSent(text, conversation), text };
}

function unsentText({ conversation, draft }: ConversationFacts): string | null {
  return draft === null || timesSent(draft.text, conversation) > draft.sentBefore
    ? null
    : draft.text;
}

function answerBox({
  isSending,
  lastMessageId,
  leadAddress,
  mailbox,
  messages,
  notice,
  sendTo,
  written,
}: AnswerFacts): AnswerBox {
  const attempt = messages.findLast(isAttempt);
  const state = attempt?.state;
  const isUnsure = state === "sending" || state === "unconfirmed" || state === "unchecked";
  const box = {
    action: null,
    isLocked: isSending || isUnsure,
    line: null,
    recipient: isSameAddress(sendTo, leadAddress) ? null : sendTo,
    text: (isUnsure ? null : written) ?? attempt?.text ?? "",
  };

  if (state === "unconfirmed") {
    return { ...box, line: sendingLines.email.checking };
  }

  if (isSending || state === "sending") {
    return { ...box, action: { type: "sending" } };
  }

  if (mailbox === "signed_out") {
    return { ...box, action: { type: "reconnect" }, line: sendingLines.email.signedOut };
  }

  if (state === "unchecked") {
    return { ...box, action: { type: "check" }, line: sendingLines.email.unchecked };
  }

  if (mailbox !== "connected") {
    return { ...box, line: sendingLines.email.unavailable };
  }

  const text = box.text.trim();
  const failure =
    attempt?.failure && attempt.text === text ? sendingFailures.email[attempt.failure] : null;
  const answer = { lastMessageId, text };
  const isMissing = state === "not_found";

  return {
    ...box,
    action: text === "" ? { type: "waiting" } : { answer, type: isMissing ? "send_again" : "send" },
    line: isMissing ? (failure ?? sendingLines.email.notFound) : (notice ?? failure),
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

export function answeredChannel(
  conversation: LeadConversationDto | undefined,
): MessageChannel | null {
  return conversation?.messages.findLast(isIncoming)?.channel ?? null;
}

export function conversationView(
  facts: ConversationFacts,
  channel: MessageChannel,
  leadName: string,
): ConversationView | null {
  const { conversation = NOTHING_SAID, isSending, notice, sending } = facts;
  const messages = messagesOn(channel, conversation);
  const last = messages.at(-1);

  if (sending?.status !== "on" || last === undefined || !messages.some(isIncoming)) {
    return null;
  }

  const answering = conversation.answering.find((one) => one.channel === channel);
  const leadAddress = messages.find(({ kind }) => kind === "first")?.sendTo;
  const context = { answering, leadAddress, leadName };
  const entries = messages
    .filter((message) => message.kind === "answer" && !isAttempt(message))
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
          isSending,
          lastMessageId: last.id,
          leadAddress,
          mailbox: sending.accounts.find(({ kind }) => kind === "email")?.state,
          messages,
          notice,
          sendTo: answering.sendTo,
          written: unsentText(facts),
        }),
      };
    case "teammate":
      return { ...view, note: `${answering.name} is talking to this lead.` };
    case "nobody":
      return { ...view, note: DISCONNECTED };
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
