import {
  type AccountAtUnipile,
  LeadMessageFailure,
  LeadRelation,
  repositories,
  type RunningSequence,
  SendingAccountKind,
  SendingAccountStatus,
  type UnmetLead,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { readConnectionWhenDue } from "../sending/connections.js";
import { sequenceConstants } from "./constants.js";
import { connectionOf, failureFrom, NoPlaceError, readPerson, type StepTask } from "./step-task.js";

/**
 * Reads who a lead is on LinkedIn before an email goes out, as they may answer it there. Without
 * LinkedIn nobody would hear of that anyway, and a profile that can't be read stops no email.
 */
export async function meetOnLinkedin(task: StepTask): Promise<LeadMessageFailure | null> {
  const { personAddress: address, sequence, step } = task;
  const { organizationId, senderId: userId } = sequence;
  const account = await repositories.sendingAccount.findConnected({
    kind: SendingAccountKind.linkedin,
    organizationId,
    userId,
  });

  if (address === null || account?.status !== SendingAccountStatus.running) {
    return null;
  }

  const onLinkedin = { ...task, account, address };
  const known = await connectionOf(onLinkedin);
  const startedAt = new Date();

  if (known?.personId != null || known?.relation === LeadRelation.unreachable) {
    return null;
  }

  try {
    await readPerson(onLinkedin);
    return null;
  } catch (err) {
    if (err instanceof NoPlaceError) {
      throw err;
    }

    await failureFrom(onLinkedin, err, startedAt);
    return step.tries < sequenceConstants.maxLaterReads ? LeadMessageFailure.unavailable : null;
  }
}

async function meet(
  { organizationId }: RunningSequence,
  account: AccountAtUnipile,
  { address, leadId }: UnmetLead,
): Promise<void> {
  const profile = { address, leadId, organizationId };
  await readConnectionWhenDue(account, profile, sequenceConstants.peopleMetLaterPerDay);
  await repositories.leadStep.savePerson(leadId);
}

/** Reads who the leads are that got an email while LinkedIn couldn't say so, a few at a time. */
export async function meetLater(
  sequence: RunningSequence,
  account: AccountAtUnipile,
): Promise<void> {
  const startedAt = new Date();
  const unmet = await repositories.leadStep.listUnmet({
    campaignId: sequence.campaignId,
    limit: sequenceConstants.peopleMetLaterPerRun,
    readBefore: new Date(startedAt.getTime() - time.ONE_DAY),
    sendingAccountId: account.id,
  });

  for (const lead of unmet) {
    try {
      await meet(sequence, account, lead);
    } catch (err) {
      await failureFrom({ account, step: { id: lead.leadStepId } }, err, startedAt);
      return;
    }
  }
}
