import {
  type LeadMessage,
  LeadMessageKind,
  LeadMessageState,
  LeadStepAnswer,
  MessageChannel,
  repositories,
  type SendingAccount,
} from "@huglead/db";
import type { EngineMessageOf } from "../messages.js";
import { type Outcome, recordOutcome } from "../outcomes.js";
import { reportFailure } from "../report-failure.js";
import { momentAfter, receivedIdOf } from "../sending/conversation.js";
import { accountOf, lookFor, settleByLooking } from "../sending/look-up.js";
import { bareMessageId, isSameAddress, messageIdForms } from "../sending/mail-identity.js";
import { reachedLeadOf } from "../sending/reached-lead.js";
import { isContact, recordSent, settleAnswered, takeBackSent } from "../sending/settle-sent.js";
import { takeBounce, takeReply } from "../sequences/answers.js";
import { stopOtherLeadsOf } from "../sequences/same-person.js";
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
    if (isContact(message) && message.recordedAt === null) {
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

  if (message === null) {
    return;
  }

  if (message.recordedAt !== null) {
    await takeBackSent(message);
    await repositories.leadMessage.forgetRecorded(message);
  }

  await takeBounce(message);
}

function providerIdOf({
  date,
  messageId,
  sentFrom,
  text,
  unipileMessageId,
}: ReceivedJob["message"]): string {
  return messageId === null
    ? (unipileMessageId ?? JSON.stringify([date, sentFrom, text]))
    : bareMessageId(messageId);
}

async function isOwnMail(
  unipileAccountId: string,
  { folderIds }: Pick<ReceivedJob, "folderIds">,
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

  return { channel, ...(kind !== LeadMessageKind.answer && { sentText: text }) };
}

type LeadOfMessage = Pick<LeadMessage, "channel" | "leadId" | "organizationId">;

interface Receipt {
  account: SendingAccount & { unipileAccountId: string };
  answered: (LeadOfMessage & Pick<LeadMessage, "sendTo">) | null;
  stored: LeadMessage | null;
}

async function receiptOf({
  answered,
  leadMessageId,
  reached,
}: ReceivedJob): Promise<Receipt | null> {
  const stored =
    leadMessageId === null ? null : await repositories.leadMessage.findById(leadMessageId);
  const accountId = reached?.sendingAccountId ?? answered?.accountId ?? stored?.sendingAccountId;
  const account = accountId == null ? null : await repositories.sendingAccount.findById(accountId);

  if (account?.unipileAccountId == null || account.removedAt !== null) {
    return null;
  }

  const { unipileAccountId } = account;
  const deleted = answered === undefined ? null : { ...answered, channel: MessageChannel.email };

  return { account: { ...account, unipileAccountId }, answered: stored ?? deleted, stored };
}

async function settledOf({ stored }: Receipt): Promise<LeadMessage | null> {
  return stored === null ? null : repositories.leadMessage.findById(stored.id);
}

async function leadOf(
  { reached }: ReceivedJob,
  { account: { unipileAccountId }, answered }: Receipt,
  writtenAt: Date,
): Promise<LeadOfMessage | null> {
  if (!reached) {
    return answered;
  }

  const lead = await reachedLeadOf(reached.from, { unipileAccountId, writtenAt });
  return lead === null ? null : { ...lead, channel: reached.channel };
}

async function hasArrivedBefore(
  lead: Pick<LeadMessage, "leadId" | "organizationId">,
  { messageId, unipileMessageId }: ReceivedJob["message"],
): Promise<boolean> {
  const forms = messageIdForms(messageId);
  const conversation = await repositories.leadMessage.listByLead(lead);

  return conversation.some(
    (one) =>
      (one.messageId !== null && forms.includes(one.messageId)) ||
      (one.unipileMessageId !== null && one.unipileMessageId === unipileMessageId),
  );
}

async function store(
  id: string,
  job: ReceivedJob,
  receipt: Receipt,
  writtenAt: Date,
): Promise<LeadMessage | null> {
  const { leadMessage } = repositories;
  const { account, answered, stored } = receipt;
  const { message, reached } = job;
  const lead = await leadOf(job, receipt, writtenAt);
  const isFromLead = answered === null || isSameAddress(message.sentFrom, answered.sendTo);
  const isFromRemoved = answered !== null && stored === null && isFromLead;

  if (
    lead === null ||
    isFromRemoved ||
    (await isOwnMail(account.unipileAccountId, job, isFromLead)) ||
    (reached && (await hasArrivedBefore(lead, message)))
  ) {
    return null;
  }

  const { channel, leadId, organizationId } = lead;

  if (stored !== null && channel !== MessageChannel.direct) {
    await settleAnswered(stored);
  }

  await leadMessage.saveReceived({
    ...message,
    channel,
    id,
    leadId,
    occurredAt: momentAfter(await leadMessage.listByLead(lead), writtenAt),
    organizationId,
    sendingAccountId: account.id,
  });

  return leadMessage.findById(id);
}

export async function messageReceivedJob(job: ReceivedJob): Promise<void> {
  const { date, isAutomatic, unipileMessageId } = job.message;
  const { leadMessage } = repositories;
  const receipt = await receiptOf(job);

  if (receipt === null) {
    return;
  }

  const { account } = receipt;
  const id = receivedIdOf(account, providerIdOf(job.message));
  const known = await leadMessage.findById(id);

  if (known?.sendingAccountId === account.id && unipileMessageId !== null) {
    await leadMessage.saveMovedId(id, unipileMessageId);
  }

  const writtenAt = date === null ? new Date() : new Date(date);
  const received = known ?? (await store(id, job, receipt, writtenAt));

  if (received === null || received.recordedAt !== null) {
    return;
  }

  if (!isAutomatic) {
    const settled = await settledOf(receipt);
    const { channel, leadId, organizationId } = received;
    await stopOtherLeadsOf(received, [
      job.message.sentFrom,
      ...(settled === null ? [] : [settled.sendTo]),
    ]);
    await takeReply({ channel, leadId, leadStepId: settled?.leadStepId ?? null }, writtenAt);
    await recordOutcome(organizationId, {
      ...(settled === null ? { isSentUnknown: true } : sentBefore(settled)),
      leadId,
      outcome: "replied",
    });
  }

  await leadMessage.markRecorded(received, new Date());
}

export async function messageAnsweredJob({
  folderIds,
  isFromLead,
  leadMessageId,
  unipileAccountId,
  writtenAt,
}: EngineMessageOf<"message.answered">): Promise<void> {
  const answered = await repositories.leadMessage.findById(leadMessageId);

  if (answered?.leadStepId == null) {
    return;
  }

  const { leadId, leadStepId, organizationId } = answered;
  const step = await repositories.leadStep.findById(leadStepId);

  if (
    step?.answer === LeadStepAnswer.replied ||
    (await isOwnMail(unipileAccountId, { folderIds }, isFromLead))
  ) {
    return;
  }

  await stopOtherLeadsOf(answered, [answered.sendTo]);
  await recordOutcome(organizationId, { ...sentBefore(answered), leadId, outcome: "replied" });
  await takeReply(answered, writtenAt === null ? new Date() : new Date(writtenAt));
}
