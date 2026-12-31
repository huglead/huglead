import {
  type LeadMessage,
  LeadMessageKind,
  LeadMessageState,
  MessageChannel,
  repositories,
  type SendingAccount,
} from "@huglead/db";
import { derivedUuid } from "../../lib/idempotency.js";
import type { EngineMessageOf } from "../messages.js";
import { type Outcome, recordOutcome } from "../outcomes.js";
import { reportFailure } from "../report-failure.js";
import { momentAfter } from "../sending/conversation.js";
import { accountOf, lookFor, settleByLooking } from "../sending/look-up.js";
import { bareMessageId, isSameAddress } from "../sending/mail-identity.js";
import { recordSent, settleAnswered, takeBackSent } from "../sending/settle-sent.js";
import { isFolderOfOwnMail } from "../vendors/unipile-email.js";

type ReceivedJob = EngineMessageOf<"message.received">;

async function messageOf({
  leadMessageId,
  pressId,
}: Pick<
  EngineMessageOf<"message.look">,
  "leadMessageId" | "pressId"
>): Promise<LeadMessage | null> {
  const message = await repositories.leadMessage.findById(leadMessageId);
  return message?.pressId === pressId ? message : null;
}

export async function lookForMessageJob({
  isLast,
  ...pressed
}: EngineMessageOf<"message.look">): Promise<void> {
  const message = await messageOf(pressed);

  if (message?.state === LeadMessageState.sent) {
    if (message.kind === LeadMessageKind.first && message.recordedAt === null) {
      await recordSent(message);
    }
  } else if (
    message?.state === LeadMessageState.sending ||
    message?.state === LeadMessageState.unconfirmed
  ) {
    const { organizationId } = message;
    const connected = await repositories.sendingAccount.listConnected({ organizationId });
    const account = accountOf(message, connected);

    await (isLast
      ? settleByLooking(message, account)
      : reportFailure("lead_message_look", async () => void (await lookFor(message, account)), {
          leadMessageId: message.id,
        }));
  }
}

export async function messageBouncedJob({
  failure,
  leadMessageId: id,
  pressId,
}: EngineMessageOf<"message.bounced">): Promise<void> {
  await repositories.leadMessage.markBounced({ id, pressId }, failure);
  const message = await messageOf({ leadMessageId: id, pressId });

  if (message !== null && message.recordedAt !== null) {
    await takeBackSent(message);
    await repositories.leadMessage.forgetRecorded(message);
  }
}

function receivedIdOf(
  { id }: Pick<SendingAccount, "id">,
  { date, messageId, sentFrom, text, unipileMessageId }: ReceivedJob["message"],
): string {
  const mailId =
    messageId === null
      ? (unipileMessageId ?? JSON.stringify([date, sentFrom, text]))
      : bareMessageId(messageId);

  return derivedUuid(`received:${id}`, mailId);
}

async function isOwnMail(
  unipileAccountId: string,
  { folderIds }: ReceivedJob,
  isFromLead: boolean,
): Promise<boolean> {
  try {
    const answers = await Promise.all(
      folderIds.map(async (folderId) => isFolderOfOwnMail(unipileAccountId, folderId)),
    );

    return answers.includes(true);
  } catch (err) {
    if (isFromLead) {
      return false;
    }

    throw err;
  }
}

function sentBefore({
  channel,
  kind,
  state,
  text,
}: LeadMessage): Pick<Outcome, "channel" | "isSentUnknown" | "sentText"> {
  const isProven = channel !== MessageChannel.direct || state === LeadMessageState.sent;

  if (!isProven || kind === LeadMessageKind.request) {
    return { isSentUnknown: true };
  }

  return { channel, ...(kind === LeadMessageKind.first && { sentText: text }) };
}

export async function messageReceivedJob(job: ReceivedJob): Promise<void> {
  const { leadMessageId, message } = job;
  const answered = await repositories.leadMessage.findById(leadMessageId);
  const account = answered?.sendingAccount;

  if (!answered || !account?.unipileAccountId || account.removedAt !== null) {
    return;
  }

  const id = receivedIdOf(account, message);

  if ((await repositories.leadMessage.findById(id)) !== null) {
    if (message.unipileMessageId !== null) {
      await repositories.leadMessage.saveMovedId(id, message.unipileMessageId);
    }

    return;
  }

  const isFromLead = isSameAddress(message.sentFrom, answered.sendTo);

  if (await isOwnMail(account.unipileAccountId, job, isFromLead)) {
    return;
  }

  const { channel, leadId, organizationId } = answered;

  if (channel !== MessageChannel.direct) {
    await settleAnswered(answered);
  }

  if (!message.isAutomatic) {
    const settled = await repositories.leadMessage.findById(leadMessageId);
    await recordOutcome(organizationId, {
      ...sentBefore(settled ?? answered),
      leadId,
      outcome: "replied",
    });
  }

  const { date, ...kept } = message;
  const conversation = await repositories.leadMessage.listByLead(answered);
  await repositories.leadMessage.saveReceived({
    ...kept,
    channel,
    id,
    leadId,
    occurredAt: momentAfter(conversation, date === null ? new Date() : new Date(date)),
    organizationId,
    sendingAccountId: account.id,
  });
}
