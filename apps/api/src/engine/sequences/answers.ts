import {
  LeadRelation,
  LeadStepAnswer,
  repositories,
  SendingAccountKind,
  SendingAccountStatus,
  type AcceptedInvitations,
  type AccountAtUnipile,
  type LeadMessage,
  type LeadStep,
  type RunningSequence,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { ROOT_LINE } from "@huglead/shared/sequence";
import { claimPlaces } from "../../lib/claim-places.js";
import { reportError } from "../../lib/error-reporting.js";
import { isSequenceOn } from "../../lib/feature-flags.js";
import { reportFailure } from "../report-failure.js";
import { readConnection } from "../sending/connections.js";
import { profileLimitOf } from "../sending/daily-limit.js";
import { advance } from "./advance.js";
import { sequenceConstants } from "./constants.js";
import { moveReplied } from "./move-replied.js";

async function moveOnIfRunning(campaignId: string): Promise<void> {
  const sequence = await repositories.campaignSequence.findRunning(campaignId);

  if (sequence !== null && (await isSequenceOn(sequence.senderId))) {
    await moveReplied(sequence);
    await advance(sequence);
  }
}

/** A reply ends the way a lead is on. Only the text it answers says where they go on. */
export async function takeReply(
  { channel, leadId, leadStepId }: Pick<LeadMessage, "channel" | "leadId" | "leadStepId">,
  repliedAt: Date,
): Promise<void> {
  const campaignId = await repositories.leadStep.saveReply({
    answeredAt: new Date(),
    channel,
    leadId,
    leadStepId,
    sentBefore: repliedAt,
  });

  if (campaignId === null) {
    await repositories.sequenceLead.endReplied(leadId, { endLine: ROOT_LINE, endedAt: new Date() });
    return;
  }

  await reportFailure("sequence_replied", async () => moveOnIfRunning(campaignId), { campaignId });
}

export async function takeBounce({ leadStepId }: LeadMessage): Promise<void> {
  const campaignId =
    leadStepId === null ? null : await repositories.leadStep.saveBounce(leadStepId, new Date());

  if (campaignId !== null) {
    await reportFailure("sequence_bounced", async () => moveOnIfRunning(campaignId), {
      campaignId,
    });
  }
}

export async function takeAcceptance(invitations: AcceptedInvitations): Promise<void> {
  for (const campaignId of await repositories.leadStep.saveAccepted(invitations)) {
    await reportFailure("sequence_accepted", async () => moveOnIfRunning(campaignId), {
      campaignId,
    });
  }
}

/**
 * Asks the account that invited the lead, whoever sends by now. Resolves to `null` when that can't
 * say it today: LinkedIn signed it out, or it may not read a profile any more.
 */
async function answerAtLast(
  account: AccountAtUnipile | undefined,
  { leadId }: LeadStep,
): Promise<LeadStepAnswer | null> {
  const known =
    account === undefined
      ? null
      : await repositories.leadConnection.find({ leadId, sendingAccountId: account.id });

  if (account === undefined || known === null) {
    return LeadStepAnswer.expired;
  }

  if (account.status !== SendingAccountStatus.running) {
    return null;
  }

  if ((await claimPlaces([profileLimitOf(account)], { id: known.id })) === null) {
    return null;
  }

  const { relation } = await readConnection(account, known);

  return relation === LeadRelation.connected ? LeadStepAnswer.accepted : LeadStepAnswer.expired;
}

async function closeUnanswered(
  account: AccountAtUnipile | undefined,
  step: LeadStep,
): Promise<void> {
  const now = new Date();
  let answer: LeadStepAnswer | null = null;

  try {
    answer = await answerAtLast(account, step);
  } catch (err) {
    reportError(err, { extra: { leadStepId: step.id, phase: "sequence_answer" } });
  }

  await repositories.leadStep.change(
    step,
    answer === null && step.tries < sequenceConstants.maxLaterReads
      ? { answerBy: new Date(now.getTime() + time.ONE_DAY), tries: step.tries + 1 }
      : { answer: answer ?? LeadStepAnswer.expired, answeredAt: now },
  );
}

export async function checkUnanswered({
  campaignId,
  organizationId,
}: RunningSequence): Promise<void> {
  const unanswered = await repositories.leadStep.listUnansweredInvitations({
    before: new Date(),
    campaignId,
    limit: sequenceConstants.answersReadPerRun,
  });

  if (unanswered.length === 0) {
    return;
  }

  const accounts = await repositories.sendingAccount.listConnected({ organizationId });
  const ofLinkedin = accounts.filter(({ kind }) => kind === SendingAccountKind.linkedin);

  for (const step of unanswered) {
    await closeUnanswered(
      ofLinkedin.find(({ userId }) => userId === step.senderId),
      step,
    );
  }
}
