import { repositories, type RunningSequence } from "@huglead/db";
import { isSplitStep, walkSequence } from "@huglead/shared/sequence";
import { sequenceConstants } from "./constants.js";

function answerDaysOf({ steps }: Pick<RunningSequence, "steps">): Readonly<Record<string, number>> {
  return Object.fromEntries(
    walkSequence(steps).flatMap(({ step }) =>
      isSplitStep(step) ? [[step.id, step.within] as const] : [],
    ),
  );
}

export async function settleStuck(sequence: RunningSequence): Promise<void> {
  const { leadStep } = repositories;
  const now = new Date();
  const stuck = {
    answerDays: answerDaysOf(sequence),
    campaignId: sequence.campaignId,
    claimedUntil: new Date(now.getTime() - sequenceConstants.settledAfterMs),
  };

  await leadStep.settleStuck(stuck);
  await leadStep.settleStuckTexts(stuck, now);
}
