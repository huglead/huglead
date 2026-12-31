import {
  LeadMessageFailure,
  LeadStatus,
  type LeadStep,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  repositories,
  type RunningSequence,
  SendingAccountStatus,
  SequenceStepType,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { entryOf, isBehindReply, sequenceStepDefinitions } from "@huglead/shared/sequence";
import { releasePlaces } from "../../lib/claim-places.js";
import { claimOnce } from "../../lib/claims.js";
import { isSequenceOn } from "../../lib/feature-flags.js";
import { enqueue } from "../enqueue.js";
import { reportFailure } from "../report-failure.js";
import { ownerOf } from "../sending/daily-limit.js";
import { advance } from "./advance.js";
import { sequenceConstants } from "./constants.js";
import { prepareStep, type ReadyStep, type StepTask, waitingUntil } from "./step-actions.js";

const WAITS_AFTER: Partial<Record<LeadMessageFailure, number>> = {
  limit_reached: time.ONE_DAY,
  request_limit: time.ONE_DAY,
  signed_out: time.ONE_HOUR,
  unavailable: time.ONE_HOUR,
};

const NOT_HANDED_OUT: LeadStepChanges = { handedOutAt: null };

function afterRefusal({ tries, type }: LeadStep, failure: LeadMessageFailure): LeadStepChanges {
  const now = new Date();
  const waitMs = WAITS_AFTER[failure];

  if (waitMs !== undefined && tries < sequenceConstants.maxPutBacks) {
    return {
      ...waitingUntil(new Date(now.getTime() + waitMs)),
      claimedAt: null,
      postId: null,
      state: LeadStepState.waiting,
      tries: tries + 1,
    };
  }

  const reason =
    type === SequenceStepType.connect ? LeadStepSkip.not_invitable : LeadStepSkip.refused;

  return {
    doneAt: now,
    skippedFor: waitMs === undefined ? reason : LeadStepSkip.unavailable,
    state: LeadStepState.skipped,
  };
}

async function save(step: LeadStep, outcome: LeadMessageFailure | LeadStepChanges): Promise<void> {
  await repositories.leadStep.change(
    step,
    typeof outcome === "string" ? afterRefusal(step, outcome) : outcome,
  );
}

async function claim(
  { account, sequence, step }: StepTask,
  { postId }: ReadyStep,
): Promise<boolean> {
  const now = new Date();
  const { contacted, meeting, ready, replied } = LeadStatus;
  const untilReply = [ready, contacted];

  return repositories.leadStep.claim({
    claimedAt: now,
    handsFreeSince: new Date(now.getTime() - sequenceConstants.settledAfterMs),
    id: step.id,
    leadStatuses: isBehindReply(sequence.steps, step.stepId)
      ? [...untilReply, replied, meeting]
      : untilReply,
    postId,
    sendingAccountId: account.id,
  });
}

async function act(task: StepTask): Promise<void> {
  const { step } = task;
  const prepared = await prepareStep(task);

  if (typeof prepared === "string" || !("act" in prepared)) {
    await save(step, prepared);
    return;
  }

  if (!(await claim(task, prepared))) {
    await releasePlaces(prepared.places);
    await save(step, NOT_HANDED_OUT);
    return;
  }

  const outcome = await prepared.act();

  if (outcome !== null) {
    await save({ ...step, state: LeadStepState.doing }, outcome);
  }

  if (typeof outcome === "string") {
    await releasePlaces(prepared.places);
  }
}

async function taskOf(sequence: RunningSequence, step: LeadStep): Promise<StepTask | null> {
  const { organizationId, senderId: userId } = sequence;
  const entry = entryOf(sequence.steps, step.stepId);
  const { channel: kind } = sequenceStepDefinitions[step.type];
  const [account, lead] = await Promise.all([
    repositories.sendingAccount.findConnected({ kind, organizationId, userId }),
    repositories.lead.findByIdAndOrganizationId(step.leadId, organizationId),
  ]);

  if (account?.status !== SendingAccountStatus.running || lead === null || entry === null) {
    return null;
  }

  return { account, lead, sequence, settings: entry.step, step };
}

function isDue({ dueAt, handedOutAt, state }: LeadStep): boolean {
  return state === LeadStepState.waiting && handedOutAt !== null && dueAt <= new Date();
}

export async function runStep(leadStepId: string): Promise<void> {
  const step = await repositories.leadStep.findById(leadStepId);

  if (step === null || !isDue(step)) {
    return;
  }

  const sequence = await repositories.campaignSequence.findRunning(step.campaignId);
  const isOn = sequence !== null && (await isSequenceOn(sequence.senderId));
  const task = isOn ? await taskOf(sequence, step) : null;

  if (task === null) {
    await save(step, NOT_HANDED_OUT);
    return;
  }

  const pace = `sequence:pace:${ownerOf(task.account)}`;

  if (!(await claimOnce(pace, sequenceConstants.paceMs))) {
    await enqueue(
      { type: "sequence.step", leadStepId },
      { delaySeconds: sequenceConstants.paceRetrySeconds },
    );
    return;
  }

  await act(task);
  await reportFailure("sequence_step_after", async () => advance(task.sequence), { leadStepId });
}
