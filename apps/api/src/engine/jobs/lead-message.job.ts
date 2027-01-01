import {
  type LeadMessage,
  LeadMessageKind,
  LeadMessageState,
  LeadStepAnswer,
  MessageChannel,
  repositories,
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

type Receiver = NonNullable<LeadMessage["sendingAccount"]> & { unipileAccountId: string };

interface Receipt {
  account: Receiver;
  answered: LeadMessage | null;
}

/** Which account got the message, and what of ours it answers. */
async function receiptOf({ leadMessageId, reached }: ReceivedJob): Promise<Receipt | null> {
  const answered =
    leadMessageId === null ? null : await repositories.leadMessage.findById(leadMessageId);
  const account = reached
    ? await repositories.sendingAccount.findById(reached.sendingAccountId)
    : (answered?.sendingAccount ?? null);

  return account?.unipileAccountId == null || account.removedAt !== null
    ? null
    : { account: { ...account, unipileAccountId: account.unipileAccountId }, answered };
}

/** What they answered, with the words that settling it may have brought back. */
async function settledOf({ answered }: Receipt): Promise<LeadMessage | null> {
  return answered === null ? null : repositories.leadMessage.findById(answered.id);
}

type LeadOfMessage = Pick<LeadMessage, "channel" | "leadId" | "organizationId">;

/** Looks again who it is from, as their sequence may have ended since the message arrived. */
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

/** Whether the account that the member had connected before got the same message already. */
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

/** Resolves to `null` when nobody may keep the message. */
async function store(
  id: string,
  job: ReceivedJob,
  receipt: Receipt,
  writtenAt: Date,
): Promise<LeadMessage | null> {
  const { leadMessage } = repositories;
  const { account, answered } = receipt;
  const { message, reached } = job;
  const lead = await leadOf(job, receipt, writtenAt);
  const isFromLead = answered === null || isSameAddress(message.sentFrom, answered.sendTo);

  if (
    lead === null ||
    (await isOwnMail(account.unipileAccountId, job, isFromLead)) ||
    (reached && (await hasArrivedBefore(lead, message)))
  ) {
    return null;
  }

  const { channel, leadId, organizationId } = lead;

  if (answered !== null && channel !== MessageChannel.direct) {
    await settleAnswered(answered);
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

/**
 * Keeps a message before anything else happens because of it: a reply ends sequences, and then a
 * second try of the same job couldn't tell any more whether the message may be kept.
 */
export async function messageReceivedJob(job: ReceivedJob): Promise<void> {
  const { date, isAutomatic, unipileMessageId } = job.message;
  const { leadMessage } = repositories;
  const receipt = await receiptOf(job);

  if (receipt === null) {
    return;
  }

  const id = receivedIdOf(receipt.account, providerIdOf(job.message));
  const known = await leadMessage.findById(id);

  if (known !== null && unipileMessageId !== null) {
    await leadMessage.saveMovedId(id, unipileMessageId);
  }

  const writtenAt = date === null ? new Date() : new Date(date);
  const received = known ?? (await store(id, job, receipt, writtenAt));

  if (received === null || received.recordedAt !== null) {
    return;
  }

  if (!isAutomatic) {
    const answered = await settledOf(receipt);
    const { channel, leadId, organizationId } = received;
    await takeReply({ channel, leadId, leadStepId: answered?.leadStepId ?? null }, writtenAt);
    await recordOutcome(organizationId, {
      ...(answered === null ? { isSentUnknown: true } : sentBefore(answered)),
      leadId,
      outcome: "replied",
    });
  }

  await leadMessage.markRecorded(received, new Date());
}

/**
 * Ends the sequence as any reply does, without a word of it: only the member who got it may read
 * it. The step has its answer last, which says that a second try has nothing left to do.
 */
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

  await recordOutcome(organizationId, { ...sentBefore(answered), leadId, outcome: "replied" });
  await takeReply(answered, writtenAt === null ? new Date() : new Date(writtenAt));
}
