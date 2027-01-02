import {
  LeadMessageFailure,
  LeadStatus,
  type LeadStep,
  type LeadStepChanges,
  LeadStepSkip,
  LeadStepState,
  repositories,
  type RunningSequence,
  SendingAccountKind,
  SendingAccountStatus,
  SequenceStepType,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { entryOf, isBehindReply, sequenceStepDefinitions } from "@huglead/shared/sequence";
import { releasePlaces } from "../../lib/claim-places.js";
import { claimOnce } from "../../lib/claims.js";
import { isSequenceOn } from "../../lib/feature-flags.js";
import { findCampaignOfOrganization } from "../campaign-product.js";
import { enqueue } from "../enqueue.js";
import { deleteIfRemoved } from "../person.js";
import { reportFailure } from "../report-failure.js";
import { profileAddressOf } from "../sending/connections.js";
import { type AccountAtProvider, ownerOf } from "../sending/daily-limit.js";
import { listLeftOut } from "../targeting/stop-left-out.js";
import { targetingSessionStart } from "../targeting/targeting-claims.js";
import { advance } from "./advance.js";
import { sequenceConstants } from "./constants.js";
import { personOf } from "./same-person.js";
import { prepareStep } from "./step-actions.js";
import { type ReadyStep, type StepTask, waitingUntil } from "./step-task.js";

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
  { account, person, personAddress, sequence, step }: StepTask,
  { postId, text }: ReadyStep,
  claimedAt: Date,
): Promise<boolean> {
  const { contacted, meeting, ready, replied } = LeadStatus;
  const untilReply = [ready, contacted];

  return repositories.leadStep.claim({
    changeId: sequence.changeId,
    claimedAt,
    handsFreeSince: new Date(claimedAt.getTime() - sequenceConstants.settledAfterMs),
    id: step.id,
    leadStatuses: isBehindReply(sequence.steps, step.stepId)
      ? [...untilReply, replied, meeting]
      : untilReply,
    person,
    personAddress,
    postId,
    sendingAccountId: account.id,
    text,
  });
}

async function lookAgain(leadStepId: string): Promise<void> {
  await enqueue(
    { type: "sequence.step", leadStepId },
    { delaySeconds: sequenceConstants.paceRetrySeconds },
  );
}

async function act(task: StepTask): Promise<void> {
  const { step } = task;
  const prepared = await prepareStep(task);

  if (prepared === null) {
    await lookAgain(step.id);
    return;
  }

  if (typeof prepared === "string" || !("act" in prepared)) {
    await save(step, prepared);
    return;
  }

  const claimedAt = new Date();

  if (!(await claim(task, prepared, claimedAt))) {
    await releasePlaces(prepared.places);
    await save(step, NOT_HANDED_OUT);
    return;
  }

  const outcome = await prepared.act(claimedAt);

  if (outcome !== null) {
    await save({ ...step, claimedAt, state: LeadStepState.doing }, outcome);
  }

  if (typeof outcome === "string") {
    await releasePlaces(prepared.places);
  }
}

async function taskOf(sequence: RunningSequence, step: LeadStep): Promise<StepTask | null> {
  const { organizationId, senderId: userId } = sequence;
  const entry = entryOf(sequence.steps, step.stepId);
  const { channel: kind } = sequenceStepDefinitions[step.type];
  const [account, lead, product] = await Promise.all([
    repositories.sendingAccount.findConnected({ kind, organizationId, userId }),
    repositories.lead.findByIdAndOrganizationId(step.leadId, organizationId),
    findCampaignOfOrganization(organizationId, sequence.campaignId),
  ]);

  if (
    account?.status !== SendingAccountStatus.running ||
    lead === null ||
    product === null ||
    entry === null
  ) {
    return null;
  }

  const saysWho =
    kind === SendingAccountKind.linkedin ||
    !(await repositories.leadStep.hasReached({ leadId: lead.id, senderId: userId }));
  const person = await personOf(lead);
  const personAddress = saysWho ? profileAddressOf(lead) : null;

  return { account, entry, lead, person, personAddress, product, sequence, step };
}

export function paceKeyOf(account: AccountAtProvider): string {
  return `sequence:pace:${ownerOf(account)}`;
}

async function isToRemoved({ lead }: StepTask): Promise<boolean> {
  const profileAddress = profileAddressOf(lead);
  return profileAddress !== null && (await deleteIfRemoved(profileAddress));
}

async function isLeftAlone({ lead, person, product, step }: StepTask): Promise<boolean> {
  const leftOut = await listLeftOut([lead], product);

  if (leftOut.length === 0) {
    return repositories.sequenceLead.stopReachedElsewhere(person, new Date());
  }

  if ((await targetingSessionStart(product.campaignId)) === null) {
    await repositories.sequenceLead.stopLeads(leftOut, new Date());
  } else {
    await save(step, NOT_HANDED_OUT);
  }

  return true;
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

  if ((await isToRemoved(task)) || (await isLeftAlone(task))) {
    return;
  }

  if (!(await claimOnce(paceKeyOf(task.account), sequenceConstants.paceMs))) {
    await lookAgain(leadStepId);
    return;
  }

  await act(task);
  await reportFailure("sequence_step_after", async () => advance(task.sequence), { leadStepId });
}
