import {
  type AccountAtUnipile,
  type LeadConnection,
  type LeadMessage,
  LeadMessageDirection,
  LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  LeadStatus,
  type LeadWithContext,
  MessageChannel,
  type OutgoingMessage,
  repositories,
  SendingAccountStatus,
} from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  LeadAnsweringDto,
  LeadConnectionDto,
  LeadConversationDto,
  LeadConversationMessageDto,
} from "@huglead/shared/dtos";
import { linkedinMember, mayPostComment } from "@huglead/shared/utils";
import type {
  AnswerLeadBody,
  MarkAnswerSentBody,
  PostLeadCommentBody,
  RequestLeadConnectionBody,
  SendLeadEmailBody,
  SendLeadMessageBody,
} from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { shownAddressOf } from "../engine/lead-links.js";
import { currentMessagesOf } from "../engine/lead-messages.js";
import { reportFailure } from "../engine/report-failure.js";
import {
  profileAddressOf,
  readConnectionWhenDue,
  wasNeverSent,
} from "../engine/sending/connections.js";
import { answerSubject, momentAfter, withoutQuotes } from "../engine/sending/conversation.js";
import {
  accountOf,
  currentStateOf,
  isFrom,
  mayGoElsewhere,
  settleBeforeElsewhere,
  settleByLooking,
} from "../engine/sending/look-up.js";
import { isToSamePlace } from "../engine/sending/lost-presses.js";
import { isSameAddress } from "../engine/sending/mail-identity.js";
import {
  isSequenceSending,
  pressAnswer,
  pressFirst,
  type PressResult,
} from "../engine/sending/press.js";
import { senderOf } from "../engine/sending/senders.js";
import { settleUnclear } from "../engine/sending/settle-sent.js";
import { takeOverAfterSending } from "../engine/sequences/take-over.js";
import { hasOwnWords } from "../engine/sources/engagement.js";
import { type LeadViewer, requestedLead } from "./requested-lead.js";

const FAILURE_SHOWN_MS = time.ONE_HOUR;

const LASTING_FAILURES: ReadonlySet<LeadMessageFailure> = new Set([
  LeadMessageFailure.asked_recently,
  LeadMessageFailure.refused,
  LeadMessageFailure.post_gone,
  LeadMessageFailure.comments_closed,
]);

const HOLDS_NEXT_UP: ReadonlySet<LeadMessageState> = new Set([
  LeadMessageState.sending,
  LeadMessageState.unconfirmed,
  LeadMessageState.unchecked,
]);

const MAY_BE_SENT: ReadonlySet<LeadStatus> = new Set([
  LeadStatus.ready,
  LeadStatus.contacted,
  LeadStatus.replied,
  LeadStatus.meeting,
]);

interface SeenMessage {
  address: string;
  after: string | null;
  channel: MessageChannel;
  subject: string | null;
  text: string;
}

function shownFailureOf(
  { failure, occurredAt, sendingAccount, state }: LeadMessage,
  { userId }: LeadViewer,
  now: Date,
): LeadConversationMessageDto["failure"] {
  if (
    failure === null ||
    failure === LeadMessageFailure.note_refused ||
    failure === LeadMessageFailure.relation_changed ||
    failure === LeadMessageFailure.signed_out
  ) {
    return null;
  }

  const isOld = now.getTime() - occurredAt.getTime() >= FAILURE_SHOWN_MS;
  const isShown =
    state === LeadMessageState.bounced ||
    (sendingAccount?.userId === userId && (!isOld || LASTING_FAILURES.has(failure)));

  return isShown ? failure : null;
}

interface MemberView {
  accounts: readonly AccountAtUnipile[];
  now: Date;
  viewer: LeadViewer;
}

function toMessageDto(
  message: LeadMessage,
  { accounts, now, viewer }: MemberView,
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
    text: isIncoming && channel === MessageChannel.email ? withoutQuotes(text) : text,
    sendTo,
    sentFrom: isIncoming ? sentFrom : null,
    occurredAt: occurredAt.toISOString(),
    isAutomatic,
    attachmentCount,
    state: currentStateOf(message, now),
    failure: shownFailureOf(message, viewer, now),
    pressId,
    canCheck: !isIncoming && accountOf(message, accounts) !== null,
  };
}

function toConnectionDto({ acceptedAt, address, relation }: LeadConnection): LeadConnectionDto {
  return { address, isAccepted: acceptedAt !== null, relation };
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
  const { channel, kind, sendingAccount, state } = message;
  const isSettled = state === LeadMessageState.sent || state === LeadMessageState.bounced;

  if (kind === LeadMessageKind.request) {
    return sendingAccount?.userId === userId && sendingAccount.removedAt === null;
  }

  if (kind === LeadMessageKind.step) {
    return !wasNeverSent(message);
  }

  if (!isOurAnswer(message) || isSettled) {
    return true;
  }

  const answers = conversation.filter((other) => other.channel === channel && isOurAnswer(other));
  const shown = answers.findLast((answer) => HOLDS_NEXT_UP.has(answer.state)) ?? answers.at(-1);

  return shown === message && sendingAccount?.userId === userId;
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
  { address, channel, subject, text }: SeenMessage,
): Promise<void> {
  const { messages } = await currentMessagesOf(lead);
  const message = messages.find((inUse) => inUse.channel === channel);

  if (
    message === undefined ||
    shownAddressOf(message) !== address ||
    message.subject !== subject ||
    message.text !== text
  ) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.MESSAGE_CHANGED });
  }
}

function mayCarryComment(
  { topSignal }: LeadWithContext,
  { address, text }: PostLeadCommentBody,
): boolean {
  return topSignal !== null && !hasOwnWords(topSignal) && mayPostComment(address, text);
}

async function runningAccountOf(
  { organizationId, userId }: LeadViewer,
  message: Pick<LeadMessage, "channel" | "kind">,
): Promise<AccountAtUnipile | null> {
  const account = await repositories.sendingAccount.findConnected({
    kind: senderOf(message).accountKind,
    organizationId,
    userId,
  });

  return account?.status === SendingAccountStatus.running ? account : null;
}

async function mayPressAgain(
  previous: LeadMessage | null,
  account: AccountAtUnipile,
): Promise<boolean> {
  const isBouncedAfterLost =
    previous?.state === LeadMessageState.bounced && previous.lostPresses.length > 0;

  if (previous?.state !== LeadMessageState.not_found && !isBouncedAfterLost) {
    return true;
  }

  if (isFrom(previous, account)) {
    return (await settleByLooking(previous, account)) === LeadMessageState.not_found;
  }

  if (isBouncedAfterLost) {
    await repositories.leadMessage.markUnsure(previous, LeadMessageState.unchecked);
  }

  return false;
}

async function lastToPressAfter(
  previous: LeadMessage | null,
  sendTo: string,
  account: AccountAtUnipile,
): Promise<LeadMessage | null | undefined> {
  if (previous !== null && mayGoElsewhere(previous, sendTo)) {
    return isFrom(previous, account) ? settleBeforeElsewhere(previous, account, sendTo) : undefined;
  }

  return (await mayPressAgain(previous, account)) ? previous : undefined;
}

async function lastRequestBefore(
  previous: LeadMessage | null,
  sendTo: string,
  account: AccountAtUnipile,
): Promise<LeadMessage | null | undefined> {
  if (previous === null || isToSamePlace(previous, sendTo)) {
    return (await mayPressAgain(previous, account)) ? previous : undefined;
  }

  const state = currentStateOf(previous, new Date());

  if (state === LeadMessageState.unchecked) {
    await repositories.leadMessage.markUnsure(previous, state);
  }

  return { ...previous, state };
}

function answerOf(
  answered: LeadMessage,
  conversation: readonly LeadMessage[],
  text: string,
): OutgoingMessage {
  const { channel, leadId, organizationId, sendTo } = answered;
  const first = conversation.find(({ kind }) => kind === LeadMessageKind.first);

  return {
    channel,
    id: crypto.randomUUID(),
    kind: LeadMessageKind.answer,
    leadId,
    organizationId,
    pressId: crypto.randomUUID(),
    sendTo,
    subject: answerSubject(first === undefined ? answered.subject : first.subject),
    text,
  };
}

interface TriesBefore {
  last: LeadMessage | null;
  same: LeadMessage | null;
}

function triesBefore(
  conversation: readonly LeadMessage[],
  { sendTo, text }: OutgoingMessage,
): TriesBefore {
  const tries = conversation.filter(
    (message) => isOurAnswer(message) && message.state !== LeadMessageState.failed,
  );
  const same = tries.findLast(
    (message) =>
      message.state === LeadMessageState.not_found &&
      message.text === text &&
      isSameAddress(message.sendTo, sendTo),
  );

  return { last: tries.at(-1) ?? null, same: same ?? null };
}

/** Whoever writes to a lead has them from then on, unless a sequence was quicker. */
async function afterPress(viewer: LeadViewer, result: PressResult): Promise<void> {
  if (result === "out") {
    await takeOverAfterSending(viewer);
  } else if (result === "refused" && (await isSequenceSending(viewer.leadId))) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.SEQUENCE_SENDING });
  }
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
    const lead = await requestedLead(viewer.organizationId, viewer.leadId);
    return this.sendFirst(viewer, lead, { ...seen, channel: MessageChannel.email });
  }

  public async postComment(
    viewer: LeadViewer,
    seen: PostLeadCommentBody,
  ): Promise<LeadConversationDto> {
    const lead = await requestedLead(viewer.organizationId, viewer.leadId);

    return mayCarryComment(lead, seen)
      ? this.sendFirst(viewer, lead, { ...seen, channel: MessageChannel.reply, subject: null })
      : this.conversationFor(viewer);
  }

  public async sendMessage(
    viewer: LeadViewer,
    seen: SendLeadMessageBody,
  ): Promise<LeadConversationDto> {
    const lead = await requestedLead(viewer.organizationId, viewer.leadId);

    return linkedinMember(seen.address) === null
      ? this.conversationFor(viewer)
      : this.sendFirst(viewer, lead, { ...seen, channel: MessageChannel.direct, subject: null });
  }

  public async requestConnection(
    viewer: LeadViewer,
    { address, after }: RequestLeadConnectionBody,
  ): Promise<LeadConversationDto> {
    const { leadId, organizationId, userId } = viewer;
    const lead = await requestedLead(organizationId, leadId);
    const place = { channel: MessageChannel.direct, kind: LeadMessageKind.request };
    const account = await runningAccountOf(viewer, place);
    const previous =
      account === null
        ? null
        : await repositories.leadMessage.findRequest({ leadId, sendingAccountId: account.id });

    if (account !== null && (previous?.pressId ?? null) === after) {
      if (profileAddressOf(lead) !== address) {
        throw new HTTPException(httpStatus.CONFLICT, { message: errors.MESSAGE_CHANGED });
      }

      const last = await lastRequestBefore(previous, address, account);

      if (last !== undefined) {
        const pressed = await pressFirst({
          account,
          leadStepId: null,
          message: {
            ...place,
            id: last?.id ?? crypto.randomUUID(),
            leadId,
            organizationId,
            pressId: crypto.randomUUID(),
            sendTo: address,
            subject: null,
            text: "",
          },
          previous: last,
          userId,
        });
        await afterPress(viewer, pressed);
      }
    }

    return this.conversationFor(viewer);
  }

  public async lookAtLinkedin(viewer: LeadViewer): Promise<LeadConversationDto> {
    const { leadId, organizationId } = viewer;
    const lead = await requestedLead(organizationId, leadId);
    const address = profileAddressOf(lead);
    const place = { channel: MessageChannel.direct, kind: LeadMessageKind.first };
    const [account, first] = await Promise.all([
      runningAccountOf(viewer, place),
      repositories.leadMessage.findFirstTo({ channel: place.channel, leadId }),
    ]);
    const isWritten =
      (lead.sentText !== null && lead.sentChannel === place.channel) ||
      (first !== null && !wasNeverSent(first));

    if (account !== null && address !== null && !isWritten && MAY_BE_SENT.has(lead.status)) {
      await reportFailure(
        "lead_connection_read",
        async () => readConnectionWhenDue(account, { address, leadId, organizationId }),
        { sendingAccountId: account.id },
      );
    }

    return this.conversationFor(viewer);
  }

  public async check(viewer: LeadViewer, channel: MessageChannel): Promise<LeadConversationDto> {
    const { leadId, organizationId, userId } = viewer;
    await requestedLead(organizationId, leadId);
    const [messages, accounts] = await Promise.all([
      repositories.leadMessage.listByLead(viewer),
      repositories.sendingAccount.listConnected({ organizationId, userId }),
    ]);
    const now = new Date();
    const unchecked = messages.filter(
      (message) =>
        message.channel === channel && currentStateOf(message, now) === LeadMessageState.unchecked,
    );

    for (const message of unchecked) {
      const account = accountOf(message, accounts);

      if (account !== null) {
        await settleByLooking(message, account);
      }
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
    const seen = conversation.slice(0, conversation.findIndex(isLastSeen) + 1);
    const answered = seen.findLast(isFromPerson);

    if (answered === undefined) {
      return this.conversationFor(viewer);
    }

    if ((await answeringOf(answered, viewer)).by === "teammate") {
      throw new HTTPException(httpStatus.FORBIDDEN, { message: errors.FORBIDDEN });
    }

    const account = await runningAccountOf(viewer, answered);
    const message = answerOf(answered, conversation, body.text);
    const { last, same } = triesBefore(conversation, message);
    const isHeldUp = conversation.some(
      (other) => isOurAnswer(other) && HOLDS_NEXT_UP.has(other.state),
    );

    if (
      !isHeldUp &&
      account !== null &&
      account.id === answered.sendingAccountId &&
      (same === last || (await mayPressAgain(same, account))) &&
      (await mayPressAgain(last, account))
    ) {
      const pressed = await pressAnswer({
        account,
        after: seen.findLast(isOurAnswer)?.id ?? null,
        message,
        occurredAt: momentAfter(messages, new Date()),
        repliesTo: answered,
        sentBefore: body.sentBefore,
        unsureSince: same?.unsureSince ?? null,
        userId,
      });
      await afterPress(viewer, pressed);
    }

    return this.conversationFor(viewer);
  }

  public async markAnswerSent(
    viewer: LeadViewer,
    { pressId }: MarkAnswerSentBody,
  ): Promise<LeadConversationDto> {
    await requestedLead(viewer.organizationId, viewer.leadId);
    const messages = await repositories.leadMessage.listByLead(viewer);
    const message = messages.find((one) => one.pressId === pressId);
    const isTheirs =
      message?.kind === LeadMessageKind.first ||
      (message?.kind === LeadMessageKind.answer &&
        message.sendingAccount?.userId === viewer.userId);

    if (isTheirs && currentStateOf(message, new Date()) === LeadMessageState.unchecked) {
      await settleUnclear(message);
      await takeOverAfterSending(viewer);
    }

    return this.conversationFor(viewer);
  }

  private async sendFirst(
    viewer: LeadViewer,
    lead: LeadWithContext,
    seen: SeenMessage,
  ): Promise<LeadConversationDto> {
    const { leadId, organizationId, userId } = viewer;
    const { address: sendTo, after, channel, subject, text } = seen;
    const kind = LeadMessageKind.first;
    const [previous, account] = await Promise.all([
      repositories.leadMessage.findFirstTo({ channel, leadId }),
      runningAccountOf(viewer, { channel, kind }),
    ]);

    if (account !== null && (previous?.pressId ?? null) === after) {
      await assertUnchanged(lead, seen);
      const last = await lastToPressAfter(previous, sendTo, account);

      if (last !== undefined) {
        const id = last?.id ?? crypto.randomUUID();
        const pressId = crypto.randomUUID();
        const place = { channel, id, kind, leadId, organizationId, pressId };
        const message = { ...place, sendTo, subject, text };
        const press = { account, leadStepId: null, message, previous: last, userId };
        await afterPress(viewer, await pressFirst(press));
      }
    }

    return this.conversationFor(viewer);
  }

  private async conversationFor(viewer: LeadViewer): Promise<LeadConversationDto> {
    const { organizationId, userId } = viewer;
    const [messages, connection, accounts] = await Promise.all([
      repositories.leadMessage.listByLead(viewer),
      repositories.leadConnection.findForMember(viewer),
      repositories.sendingAccount.listConnected({ organizationId, userId }),
    ]);
    const now = new Date();
    const lastFromPerson = new Map(
      messages.filter(isFromPerson).map((message) => [message.channel, message]),
    );

    return {
      messages: messages
        .filter((message) => isShownTo(message, viewer, messages))
        .map((message) => toMessageDto(message, { accounts, now, viewer })),
      answering: await Promise.all(
        [...lastFromPerson.values()].map(async (message) => answeringOf(message, viewer)),
      ),
      connection: connection === null ? null : toConnectionDto(connection),
    };
  }
}
