import {
  type CampaignProduct,
  type LeadWithContext,
  repositories,
  type SignalGradeResult,
  type SignalGradeWithSignal,
} from "@huglead/db";
import { reportError } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { hashOf } from "../fingerprint.js";
import { createLeads } from "../grading/create-leads.js";
import { type FilterProfile, findFilterReason } from "../grading/free-filters.js";
import {
  type GradeExample,
  gradeSignals,
  type GradingAnswer,
  type ModelGrade,
} from "../grading/grader.js";
import { companyLookup, nameCompany } from "../grading/name-company.js";
import { ownPeopleOf } from "../grading/own-people.js";
import {
  type DecidedLeads,
  decidedLeadsOf,
  founderNotes,
  learnFrom,
  type RejectionLessons,
} from "../grading/rejection-lessons.js";
import {
  canHaveSecondAction,
  linkSecondActions,
  raiseReactions,
} from "../grading/second-actions.js";
import { fitLossesOf, weighedGrade } from "../grading/weigh-grades.js";
import type { UnfinishedJob } from "../handlers.js";
import type { EngineMessageOf } from "../messages.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { oldestPostedAt } from "../signals.js";
import { findProductAfterWait } from "../targeting/after-wait.js";
import { withLinkedInNames } from "../targeting/employer.js";
import { usageRecorder } from "../usage.js";
import { runClaimed } from "./run-claimed.js";

interface FilteredBatch {
  filtered: SignalGradeWithSignal[];
  passed: SignalGradeWithSignal[];
}

interface GradeUpdate {
  grade: SignalGradeWithSignal;
  result: SignalGradeResult;
}

interface GradingContext {
  decided: DecidedLeads;
  learned: RejectionLessons;
  now: Date;
  product: CampaignProduct & FilterProfile;
}

const { gradeExamplesPerOutcome } = engineConstants;

function toExample({ topSignal }: LeadWithContext): GradeExample[] {
  return topSignal === null ? [] : [{ headline: topSignal.authorHeadline, text: topSignal.text }];
}

async function storeGrades(updates: readonly GradeUpdate[]): Promise<SignalGradeWithSignal[]> {
  const stored = await Promise.all(
    updates.map(async ({ grade, result }) =>
      (await repositories.signalGrade.complete(grade.id, result)) ? [grade] : [],
    ),
  );

  return stored.flat();
}

async function applyFreeFilters(
  product: FilterProfile,
  pending: readonly SignalGradeWithSignal[],
  now: Date,
): Promise<FilteredBatch> {
  const postedAfter = oldestPostedAt(now);
  const checked = pending.map((grade) => ({
    filterReason: findFilterReason(grade.signal, product, postedAfter),
    grade,
  }));

  return {
    filtered: await storeGrades(
      checked.flatMap(({ filterReason, grade }) =>
        filterReason === null ? [] : [{ grade, result: { filterReason, gradedAt: now } }],
      ),
    ),
    passed: checked.flatMap(({ filterReason, grade }) => (filterReason === null ? [grade] : [])),
  };
}

async function askGrader(
  { decided, learned, now, product }: GradingContext,
  grades: readonly SignalGradeWithSignal[],
): Promise<GradingAnswer> {
  return gradeSignals(
    {
      accepted: decided.accepted.slice(0, gradeExamplesPerOutcome).flatMap(toExample),
      now,
      product,
      rejected: founderNotes(decided.rejected.slice(0, gradeExamplesPerOutcome)),
      signals: grades.map(({ signal }) => signal),
      turnedDownFor: learned.turnedDownFor,
    },
    {
      model: engineConstants.graderModel,
      recordUsage: usageRecorder({ productId: product.id }),
    },
  );
}

async function toUpdates(
  { learned, now, product }: GradingContext,
  grades: readonly SignalGradeWithSignal[],
  answers: ReadonlyMap<string, ModelGrade>,
): Promise<GradeUpdate[]> {
  const findDomain = companyLookup(product.id);
  const fitLosses = await fitLossesOf(
    grades.map(({ signal }) => signal),
    learned,
  );
  const updates = await Promise.all(
    grades.map(async (grade) => {
      const answer = answers.get(grade.signalId);

      if (answer === undefined) {
        return [];
      }

      const { company, ...scored } = answer;
      const isLead = scored.score >= engineConstants.leadScoreThreshold;
      const signal = await nameCompany(grade.signal, isLead ? company : null, findDomain);
      const filterReason = findFilterReason(signal, product, oldestPostedAt(now), scored.kind);
      const fitLoss = fitLosses.get(grade.signalId) ?? 0;
      const weighed = {
        ...scored,
        ...weighedGrade(answer, grade.signal, { fitLoss, gradedAt: now }),
      };

      return [
        {
          grade,
          result: { ...(filterReason === null ? weighed : { filterReason }), gradedAt: now },
        },
      ];
    }),
  );

  return updates.flat();
}

async function countGrades(
  campaignId: string,
  grades: readonly SignalGradeWithSignal[],
  now: Date,
): Promise<void> {
  const byQuery = Map.groupBy(grades, ({ queryId }) => queryId);

  await Promise.all(
    [...byQuery].map(async ([queryId, { length: graded }]) => {
      if (queryId !== null) {
        await repositories.productQuery.recordGrades({
          campaignId,
          graded,
          leads: 0,
          now,
          queryId,
        });
      }
    }),
  );
}

async function gradePosts(found: CampaignProduct, signalIds: readonly string[]): Promise<void> {
  const now = new Date();
  const { campaignId, id: productId } = found;
  const product = { ...(await withLinkedInNames(found)), ownPeople: await ownPeopleOf(found) };

  const pending = await repositories.signalGrade.listUngraded({ campaignId, productId }, signalIds);
  const { filtered, passed } = await applyFreeFilters(product, pending, now);
  const decided = await decidedLeadsOf(campaignId);
  const learned = await learnFrom(product, decided);
  const context = { decided, learned, now, product };
  const { failures, grades: answers } = await askGrader(context, passed);
  const [failure, otherFailure] = failures;

  if (failures.length > 1 && String(otherFailure) !== String(failure)) {
    reportError(otherFailure, { extra: { campaignId, phase: "grade_people" } });
  }

  const graded = await storeGrades(await toUpdates(context, passed, answers));
  const unanswered = passed.filter(({ signalId }) => !answers.has(signalId));

  await repositories.signalGrade.release(unanswered.map(({ id }) => id));
  await countGrades(campaignId, [...filtered, ...graded], now);

  const isRetry = pending.length < signalIds.length;
  const isWorthLooking = isRetry || passed.some(({ signal }) => canHaveSecondAction(signal));
  const raised = isWorthLooking
    ? await raiseReactions({ campaignId, learned, now, signalIds })
    : [];

  await createLeads({
    campaignId,
    now,
    productId,
    signalIds: [...new Set([...signalIds, ...raised])],
  });
  await linkSecondActions({ campaignId, now, signalIds: raised });

  if (failure !== undefined) {
    if (!isMissingKey(failure)) {
      throw failure;
    }

    await reportMissingKey("OPENROUTER_API_KEY");
    return;
  }

  if (unanswered.length > 0) {
    throw new Error(
      `The grader answered for ${String(answers.size)} of ${String(passed.length)} signals`,
    );
  }
}

export async function gradeSignalsJob(
  message: EngineMessageOf<"signals.grade">,
): Promise<UnfinishedJob | undefined> {
  const { campaignId, signalIds, waitedFor } = message;
  const product = await findProductAfterWait(message, message);

  if (product === "waiting") {
    return product;
  }

  if (product === null || product.status === "paused") {
    return undefined;
  }

  if (waitedFor === undefined) {
    await gradePosts(product, signalIds);
    return undefined;
  }

  await runClaimed(`engine:grade:${hashOf([campaignId, signalIds])}`, message, async () =>
    gradePosts(product, signalIds),
  );
  return undefined;
}
