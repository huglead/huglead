import { type NewsStoryPhoto, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportError } from "../../lib/error-reporting.js";
import { storageService } from "../../services/storage.service.js";
import { engineConstants } from "../constants.js";
import { deleteLeftoverDrafts, deleteLostDrafts } from "../content-posts/leftover-drafts.js";

const { cleanupBatchesPerRun, cleanupPeopleBatchSize: batchSize } = engineConstants;
const { retentionMs } = engineConstants.contentNews;
const { discardedForMs } = engineConstants.contentWriting;
const LONGEST_JOB_MS = time.FIFTEEN_MINUTES;

export function contentFolder(organizationId: string): string {
  return `content/${organizationId}`;
}

async function idWithoutPhoto({ id, photoKey }: NewsStoryPhoto): Promise<string[]> {
  try {
    if (photoKey !== null) {
      await storageService.deletePublicObject(photoKey);
    }

    return [id];
  } catch (err) {
    reportError(err, { extra: { newsStoryId: id, phase: "content_photo_delete" } });
    return [];
  }
}

export async function deleteOldNews(now: Date = new Date()): Promise<void> {
  const before = new Date(now.getTime() - retentionMs);

  for (let batch = 0; batch < cleanupBatchesPerRun; batch += 1) {
    const stories = await repositories.newsStory.listUnusedBefore(before, batchSize);
    const ids = (await Promise.all(stories.map(idWithoutPhoto))).flat();
    await repositories.newsStory.deleteByIds(ids);

    if (stories.length < batchSize || ids.length === 0) {
      return;
    }
  }
}

export async function deleteDiscardedPosts(now: Date = new Date()): Promise<void> {
  await deleteLeftoverDrafts();
  await deleteLostDrafts();
  await repositories.contentPost.deleteDiscarded(new Date(now.getTime() - discardedForMs));
}

export async function deleteContentOf(organizationId: string): Promise<void> {
  const jobsEndedSince = new Date(Date.now() - LONGEST_JOB_MS);

  await storageService.deletePublicFolder(contentFolder(organizationId));
  await deleteLeftoverDrafts(organizationId);
  await repositories.contentPost.deleteOfDeletedOrganization(organizationId);
  await repositories.contentSettings.deleteOfDeletedOrganization(organizationId, jobsEndedSince);
}
