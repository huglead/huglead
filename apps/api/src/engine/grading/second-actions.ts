import { repositories, type Signal, type SignalGradeWithSignal } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { isLinkedInPerson } from "../person.js";
import { oldestPostedAt } from "../signals.js";
import { STRONG_FIT } from "./engagement-fit.js";
import type { RejectionLessons } from "./rejection-lessons.js";
import { fitLossesOf, weighedGrade } from "./weigh-grades.js";

interface GradedSignals {
  campaignId: string;
  now: Date;
  signalIds: readonly string[];
}

interface RaiseReactionsInput extends GradedSignals {
  learned: RejectionLessons;
}

type UnraisedReaction = SignalGradeWithSignal & { fit: number };

const { describedNeedIntent, leadScoreThreshold } = engineConstants;

export function canHaveSecondAction({
  authorMemberUrl,
  authorProfileUrl,
}: Pick<Signal, "authorMemberUrl" | "authorProfileUrl">): boolean {
  return [authorMemberUrl, authorProfileUrl].some((url) => url !== null && isLinkedInPerson(url));
}

function isUnraised(grade: SignalGradeWithSignal): grade is UnraisedReaction {
  const { fit, intent, leadId } = grade;
  return leadId === null && fit !== null && intent !== null && intent < describedNeedIntent;
}

export async function raiseReactions({
  campaignId,
  learned,
  now,
  signalIds,
}: RaiseReactionsInput): Promise<string[]> {
  const reactions = await repositories.signalGrade.listWithSecondAction({
    campaignId,
    minFit: STRONG_FIT,
    postedAfter: oldestPostedAt(now),
    raisedIntent: describedNeedIntent,
    signalIds,
  });
  const unraised = reactions.filter(isUnraised);
  const fitLosses = await fitLossesOf(
    unraised.map(({ signal }) => signal),
    learned,
  );

  await Promise.all(
    unraised.map(async ({ fit, id, signal }) => {
      const intent = describedNeedIntent;
      const weighing = { fitLoss: fitLosses.get(signal.id) ?? 0, gradedAt: now };
      const weighed = weighedGrade({ company: null, fit, intent }, signal, weighing);

      await repositories.signalGrade.raise(id, { ...weighed, gradedAt: now, intent });
    }),
  );

  return reactions.map(({ signalId }) => signalId);
}

export async function linkSecondActions({
  campaignId,
  now,
  signalIds,
}: GradedSignals): Promise<void> {
  if (signalIds.length > 0) {
    await repositories.signalGrade.linkSecondActions({
      campaignId,
      minScore: leadScoreThreshold,
      postedAfter: oldestPostedAt(now),
      signalIds,
    });
  }
}
