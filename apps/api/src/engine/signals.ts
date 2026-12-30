import {
  type PendingGrade,
  type PeopleLimit,
  repositories,
  type SignalQuery,
  type SignalSource,
} from "@huglead/db";
import { chunksOf } from "./chunks.js";
import { engineConstants } from "./constants.js";
import { enqueueAll, MAX_MESSAGES_PER_BATCH } from "./enqueue.js";
import { SIGNALS_PER_CALL } from "./grading/constants.js";
import type { EngineMessageOf } from "./messages.js";
import { authorProfileUrlOf, removedAuthorsOf } from "./person.js";
import { searchingPreviewEndsAfter } from "./preview/constants.js";
import type { NewSignal } from "./sources/adapter.js";
import { cleanUntrustedField, cleanUntrustedText } from "./untrusted-text.js";
import { parseWebUrl } from "./web-url.js";

interface UnqueuedGrades {
  campaignId?: string;
  now: Date;
  queryId: string;
}

interface GradeStoredSignalsInput extends UnqueuedGrades {
  campaignId: string;
}

interface GradeJob {
  gradeIds: string[];
  message: EngineMessageOf<"signals.grade">;
}

const UNQUEUED_PAGE_SIZE = MAX_MESSAGES_PER_BATCH * SIGNALS_PER_CALL;

export function oldestPostedAt(now: Date): Date {
  return new Date(now.getTime() - engineConstants.signalMaxAgeMs);
}

function peopleLimitAt(now: Date): PeopleLimit {
  const { budgetWindowMs, competitorEmployees } = engineConstants;

  return {
    max: competitorEmployees.people.maxPerMonth,
    since: new Date(now.getTime() - budgetWindowMs),
  };
}

function webUrlOrNull(value: string | null): string | null {
  return value === null ? null : (parseWebUrl(value)?.href ?? null);
}

function toStorable(signal: NewSignal, source: SignalSource, postedAfter: Date): NewSignal | null {
  const url = webUrlOrNull(signal.url);

  if (url === null || !(signal.postedAt >= postedAfter)) {
    return null;
  }

  const authorName = cleanUntrustedField(signal.authorName);
  const authorHandle = cleanUntrustedField(signal.authorHandle);
  const authorProfileUrl = authorProfileUrlOf({
    authorHandle,
    authorProfileUrl: signal.authorProfileUrl,
    source,
  });

  if (authorName !== null && authorProfileUrl === null) {
    return null;
  }

  return {
    ...signal,
    url,
    parentUrl: webUrlOrNull(signal.parentUrl),
    text: cleanUntrustedText(signal.text, engineConstants.signalTextMaxLength),
    authorName,
    authorHandle,
    authorHeadline: cleanUntrustedField(signal.authorHeadline),
    authorProfileUrl,
    authorAvatarUrl: webUrlOrNull(signal.authorAvatarUrl ?? null),
    companyName: cleanUntrustedField(signal.companyName),
    companyDomain: cleanUntrustedField(signal.companyDomain),
  };
}

function toGradeJobs(grades: readonly PendingGrade[]): GradeJob[] {
  const jobs: GradeJob[] = [];

  for (const { campaignId, id, productId, signalId } of grades) {
    const open = jobs.findLast(({ message }) => message.campaignId === campaignId);

    if (open === undefined || open.gradeIds.length === SIGNALS_PER_CALL) {
      jobs.push({
        gradeIds: [id],
        message: { type: "signals.grade", productId, campaignId, signalIds: [signalId] },
      });
    } else {
      open.gradeIds.push(id);
      open.message.signalIds.push(signalId);
    }
  }

  return jobs;
}

async function sendUnqueuedGrades({ campaignId, now, queryId }: UnqueuedGrades): Promise<void> {
  let grades: PendingGrade[];

  do {
    grades = await repositories.signalGrade.listUnqueued({
      campaignId,
      limit: UNQUEUED_PAGE_SIZE,
      queryId,
    });

    for (const jobs of chunksOf(toGradeJobs(grades), MAX_MESSAGES_PER_BATCH)) {
      await enqueueAll(jobs.map(({ message }) => message));
      await repositories.signalGrade.markQueued(
        jobs.flatMap(({ gradeIds }) => gradeIds),
        now,
      );
    }
  } while (grades.length === UNQUEUED_PAGE_SIZE);
}

async function sendGradesWithoutLead(now: Date, gradedBefore: Date): Promise<void> {
  const grades = await repositories.signalGrade.listWithoutLead({
    gradedAfter: new Date(now.getTime() - engineConstants.leadRetriedForMs),
    gradedBefore,
    limit: UNQUEUED_PAGE_SIZE,
    minScore: engineConstants.leadScoreThreshold,
  });

  await enqueueAll(toGradeJobs(grades).map(({ message }) => message));
}

export async function releaseOverdueGrades(now: Date = new Date()): Promise<void> {
  const overdueSince = new Date(now.getTime() - engineConstants.gradeOverdueAfterMs);

  await repositories.signalGrade.releaseOverdue(overdueSince);
  await sendGradesWithoutLead(now, overdueSince);
}

export async function storeSignals(
  query: SignalQuery,
  signals: readonly NewSignal[],
  now: Date,
  limits: readonly PeopleLimit[] = [],
): Promise<number> {
  const postedAfter = oldestPostedAt(now);
  const storable = signals
    .map((signal) => toStorable(signal, query.source, postedAfter))
    .filter((signal) => signal !== null);
  const authors = storable.map((signal) => ({ ...signal, source: query.source }));
  const removed = await removedAuthorsOf(authors);
  const { ids, inserted } = await repositories.signal.insertMissing(
    query.source,
    storable.filter(({ authorProfileUrl: url }) => url === null || !removed.has(url)),
  );

  await repositories.signal.deleteByAuthorProfileUrls([...(await removedAuthorsOf(authors))]);
  await repositories.signal.linkToQuery(query.id, ids, now, limits);
  await repositories.signalGrade.createPending({
    now,
    peopleLimit: peopleLimitAt(now),
    postedAfter,
    previewEndsAfter: searchingPreviewEndsAfter(new Date()),
    queryId: query.id,
    signalIds: ids,
  });
  await sendUnqueuedGrades({ now, queryId: query.id });

  return inserted;
}

export async function gradeStoredSignals({
  campaignId,
  now,
  queryId,
}: GradeStoredSignalsInput): Promise<void> {
  await repositories.signalGrade.createPending({
    campaignId,
    now,
    peopleLimit: peopleLimitAt(now),
    postedAfter: oldestPostedAt(now),
    previewEndsAfter: searchingPreviewEndsAfter(new Date()),
    queryId,
  });
  await sendUnqueuedGrades({ campaignId, now, queryId });
}
