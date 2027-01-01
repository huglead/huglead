import {
  type ChangedWait,
  type PlannedWait,
  repositories,
  type RunningSequence,
  type RunningSteps,
} from "@huglead/db";
import type { SequenceStep } from "@huglead/shared/dtos";
import { entryOf, waitMs, walkSequence } from "@huglead/shared/sequence";
import { arrivalsOf } from "./advance.js";
import { sequenceConstants } from "./constants.js";
import { answerDaysOf } from "./settle.js";

type EditedSequence = Pick<RunningSequence, "campaignId" | "changeId" | "steps">;

function changedWait(
  { stepId, stored, wait: before }: PlannedWait,
  wait: SequenceStep["wait"],
): ChangedWait[] {
  const [shortestMs, longestMs] = [waitMs(wait, 0), waitMs(wait, 1)];
  const longestStoredMs = waitMs(before, 1);
  const isSame = waitMs(before, 0) === shortestMs && longestStoredMs === longestMs;

  return isSame ? [] : [{ longestMs, longestStoredMs, shortestMs, stepId, stored, wait }];
}

async function isEditedWith({ campaignId, changeId }: RunningSteps): Promise<boolean> {
  const sequence = await repositories.campaignSequence.findByCampaignId(campaignId);
  return sequence?.changeId === changeId && sequence.isEditing;
}

/** Takes the leads who had finished a path on with the steps that are behind them by now. */
async function takeOnFinished(edited: RunningSteps, steps: readonly SequenceStep[]): Promise<void> {
  const { leadStep, sequenceLead } = repositories;
  const page = {
    campaignId: edited.campaignId,
    limit: sequenceConstants.leadsPerRun,
    places: walkSequence(steps).map(({ index, line, step }) => ({ index, line, stepId: step.id })),
  };
  let finished = await sequenceLead.listBeforeNewSteps(page);

  while (finished.length > 0) {
    const arriving = finished.map(({ leadId, stepId }) => ({
      entry: entryOf(steps, stepId),
      from: null,
      leadId,
    }));
    await leadStep.create(edited, arrivalsOf(arriving, new Date()));

    if ((await sequenceLead.goOn(edited, finished)) === 0 && !(await isEditedWith(edited))) {
      return;
    }

    finished = await sequenceLead.listBeforeNewSteps(page);
  }
}

/**
 * Takes everybody in a sequence over to the steps of an edit, which has to go on until after this.
 * Each statement may run twice, so that Done can be pressed again when it breaks off.
 */
export async function takeSteps({ campaignId, changeId, steps }: EditedSequence): Promise<void> {
  const { leadStep } = repositories;
  const edited = { campaignId, changeId, isEditing: true };
  const planned = await leadStep.listWaits(campaignId);
  const changes = walkSequence(steps).flatMap(({ step: { id, wait } }) =>
    planned.filter(({ stepId }) => stepId === id).flatMap((before) => changedWait(before, wait)),
  );
  await leadStep.changeWaits(edited, changes, new Date());
  await leadStep.changeAnswerDays(edited, answerDaysOf(steps));
  await takeOnFinished(edited, steps);
}
