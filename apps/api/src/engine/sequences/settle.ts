import { repositories, type RunningSequence } from "@huglead/db";
import type { SequenceStep } from "@huglead/shared/dtos";
import { isSplitStep, walkSequence } from "@huglead/shared/sequence";
import { sequenceConstants } from "./constants.js";

export function answerDaysOf(steps: readonly SequenceStep[]): Readonly<Record<string, number>> {
  return Object.fromEntries(
    walkSequence(steps).flatMap(({ step }) =>
      isSplitStep(step) ? [[step.id, step.within] as const] : [],
    ),
  );
}

/** Ends what its jobs left open, also those that began before an edit and came back after it. */
export async function settleStuck(sequence: RunningSequence): Promise<void> {
  const { leadStep } = repositories;
  const now = new Date();
  const answerDays = answerDaysOf(sequence.steps);
  const stuck = {
    answerDays,
    campaignId: sequence.campaignId,
    claimedUntil: new Date(now.getTime() - sequenceConstants.settledAfterMs),
  };

  await leadStep.settleStuck(stuck);
  await leadStep.settleStuckTexts(stuck, now);
  await leadStep.changeAnswerDays(sequence, answerDays);
}
