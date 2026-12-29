import {
  type LeadMessage,
  LeadMessageDirection,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  type LeadWithContext,
  MessageChannel,
  type OutgoingMessage,
  repositories,
  SendingAccountKind,
  SendingAccountStatus,
} from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadAnsweringDto,
  LeadConversationDto,
  LeadConversationMessageDto,
} from "@huglead/shared/dtos";
import type { AnswerLeadBody, SendLeadEmailBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { messagesInUseOf } from "../engine/lead-messages.js";
import { momentAfter, withoutQuotes } from "../engine/sending/conversation.js";
import { canLookUp, currentStateOf, settleByLooking } from "../engine/sending/look-up.js";
import { pressAnswer, pressFirst } from "../engine/sending/press.js";
import { derivedUuid } from "../lib/idempotency.js";
import { requestedLead } from "./requested-lead.js";

const FAILURE_SHOWN_MS = time.ONE_HOUR;
const REPLY_PREFIX = /^re\s*:/iu;

export interface LeadViewer {
  leadId: string;
  organizationId: string;
  userId: string;
}

function shownFailureOf(
  { failure, occurredAt, sendingAccount, state }: LeadMessage,
  { userId }: LeadViewer,
  now: Date,
): LeadConversationMessageDto["failure"] {
  if (failure === LeadMessageFailure.signed_out) {
    return null;
  }

  const isOld = now.getTime() - occurredAt.getTime() >= FAILURE_SHOWN_MS;
  const isShown =
    state === LeadMessageState.bounced ||
    (sendingAccount?.userId === userId && (!isOld || failure === LeadMessageFailure.refused));

  return isShown ? failure : null;
}

function toMessageDto(
  message: LeadMessage,
  viewer: LeadViewer,
  now: Date,
): LeadConversationMessageDto {
  const { attachmentCount, channel, direction, id, isAutomatic, kind, occurredAt } = message;
  const { pressId, sendTo, sentFrom, subject, text } = message;
  const isIncoming = direction === LeadMessageDirection.incoming;

  return {
    id,
    direction,
    kind,
    channel,
    subject,
    text: isIncoming ? withoutQuotes(text) : text,
    sendTo,
    sentFrom: isIncoming ? sentFrom : null,
    occurredAt: occurredAt.toISOString(),
    isAutomatic,
    attachmentCount,
    state: currentStateOf(message, now),
    failure: shownFailureOf(message, viewer, now),
    pressId,
    canCheck: !isIncoming && canLookUp(message, viewer.userId),
  };
}

function isOurAnswer({ direction, kind }: LeadMessage): boolean {
  return kind === LeadMessageKind.answer && direction === LeadMessageDirection.outgoing;
}

function isFromPerson({ direction, isAutomatic }: LeadMessage): boolean {
  return direction === LeadMessageDirection.incoming && !isAutomatic;
}

function isShownTo(
  message: LeadMessage,
  { userId }: LeadViewer,
  conversation: readonly LeadMessage[],
): boolean {
  const { channel, sendingAccount, state } = message;
  const isSettled = state === LeadMessageState.sent || state === LeadMessageState.bounced;

  if (!isOurAnswer(message) || isSettled) {
    return true;
  }

  const lastTry = conversation.findLast((other) => other.channel === channel && isOurAnswer(other));

  return lastTry === message && sendingAccount?.userId === userId;
}

async function answeringOf(
  { channel, sendingAccount, sendTo }: LeadMessage,
  { userId }: LeadViewer,
): Promise<LeadAnsweringDto> {
  if (sendingAccount?.userId === userId) {
    return sendingAccount.removedAt === null
      ? { by: "caller", channel, sendTo }
      : { by: "nobody", channel };
  }

  const ownerId = sendingAccount?.userId ?? null;
  const owner = ownerId === null ? null : await repositories.user.findById(ownerId);

  return owner === null ? { by: "nobody", channel } : { by: "teammate", channel, name: owner.name };
}

async function assertUnchanged(
  lead: LeadWithContext,
  { address, subject, text }: SendLeadEmailBody,
): Promise<void> {
  const product = await repositories.product.findById(lead.productId);
  const { messages } = (await messagesInUseOf([lead], product))(lead);
  const email = messages.find(({ channel }) => channel === MessageChannel.email);

  if (email?.sendTo !== address || email.subject !== subject || email.text !== text) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.MESSAGE_CHANGED });
  }
}

async function mayPressAgain(previous: LeadMessage | null, userId: string): Promise<boolean> {
  if (previous?.state !== LeadMessageState.not_found) {
    return true;
  }

  return (
    canLookUp(previous, userId) && (await settleByLooking(previous)) === LeadMessageState.not_found
  );
}

function answerOf(
  answered: LeadMessage,
  conversation: readonly LeadMessage[],
  { lastMessageId, text }: AnswerLeadBody,
): OutgoingMessage {
  const { channel, leadId, organizationId, sendTo } = answered;
  const subject = conversation.find(({ kind }) => kind === LeadMessageKind.first)?.subject ?? null;

  return {
    channel,
    id: derivedUuid(`answer:${leadId}`, JSON.stringify([lastMessageId, text])),
    kind: LeadMessageKind.answer,
    leadId,
    organizationId,
    pressId: crypto.randomUUID(),
    sendTo,
    subject: subject === null || REPLY_PREFIX.test(subject) ? subject : `Re: ${subject}`,
    text,
  };
}

export class LeadMessageService {
  public async conversation(viewer: LeadViewer): Promise<LeadConversationDto> {
    await requestedLead(viewer.organizationId, viewer.leadId);
    return this.conversationFor(viewer);
  }

  public async sendEmail(
    viewer: LeadViewer,
    seen: SendLeadEmailBody,
  ): Promise<LeadConversationDto> {
    const { leadId, organizationId, userId } = viewer;
    const channel = MessageChannel.email;
    const lead = await requestedLead(organizationId, leadId);
    const [previous, account] = await Promise.all([
      repositories.leadMessage.findFirstTo({ channel, leadId }),
      repositories.sendingAccount.findConnected({
        kind: SendingAccountKind.email,
        organizationId,
        userId,
      }),
    ]);

    if (
      account?.status === SendingAccountStatus.running &&
      (previous?.pressId ?? null) === seen.after
    ) {
      await assertUnchanged(lead, seen);

      if (await mayPressAgain(previous, userId)) {
        const { address: sendTo, after, subject, text } = seen;
        const id = previous?.id ?? crypto.randomUUID();
        const pressId = crypto.randomUUID();
        const kind = LeadMessageKind.first;
        const place = { channel, id, kind, leadId, organizationId, pressId };
        await pressFirst({ account, after, message: { ...place, sendTo, subject, text }, userId });
      }
    }

    return this.conversationFor(viewer);
  }

  public async checkEmail(viewer: LeadViewer): Promise<LeadConversationDto> {
    await requestedLead(viewer.organizationId, viewer.leadId);
    const messages = await repositories.leadMessage.listByLead(viewer);
    const now = new Date();
    const unchecked = messages.filter(
      (message) =>
        message.channel === MessageChannel.email &&
        currentStateOf(message, now) === LeadMessageState.unchecked &&
        canLookUp(message, viewer.userId),
    );

    for (const message of unchecked) {
      await settleByLooking(message);
    }

    return this.conversationFor(viewer);
  }

  public async answer(viewer: LeadViewer, body: AnswerLeadBody): Promise<LeadConversationDto> {
    const { leadId, organizationId, userId } = viewer;
    await requestedLead(organizationId, leadId);
    const messages = await repositories.leadMessage.listByLead(viewer);
    const isLastSeen = ({ id }: LeadMessage) => id === body.lastMessageId;
    const channelSeen = messages.find(isLastSeen)?.channel;
    const conversation = messages.filter(({ channel }) => channel === channelSeen);
    const answered = conversation
      .slice(0, conversation.findIndex(isLastSeen) + 1)
      .findLast(isFromPerson);

    if (answered === undefined) {
      return this.conversationFor(viewer);
    }

    if ((await answeringOf(answered, viewer)).by === "teammate") {
      throw new HTTPException(httpStatus.FORBIDDEN, { message: errors.FORBIDDEN });
    }

    const account = await repositories.sendingAccount.findConnected({
      kind: SendingAccountKind.email,
      organizationId,
      userId,
    });

    if (
      account?.id === answered.sendingAccountId &&
      account.status === SendingAccountStatus.running &&
      (await mayPressAgain(conversation.findLast(isOurAnswer) ?? null, userId))
    ) {
      await pressAnswer({
        account,
        message: answerOf(answered, conversation, body),
        occurredAt: momentAfter(messages, new Date()),
        repliesTo: answered,
        userId,
      });
    }

    return this.conversationFor(viewer);
  }

  private async conversationFor(viewer: LeadViewer): Promise<LeadConversationDto> {
    const messages = await repositories.leadMessage.listByLead(viewer);
    const now = new Date();
    const lastFromPerson = new Map(
      messages.filter(isFromPerson).map((message) => [message.channel, message]),
    );

    return {
      messages: messages
        .filter((message) => isShownTo(message, viewer, messages))
        .map((message) => toMessageDto(message, viewer, now)),
      answering: await Promise.all(
        [...lastFromPerson.values()].map(async (message) => answeringOf(message, viewer)),
      ),
    };
  }
}
