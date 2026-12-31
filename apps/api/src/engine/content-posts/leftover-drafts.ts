import { type HeldContentVersion, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { forEachRow } from "../each-row.js";
import { reportFailure } from "../report-failure.js";
import {
  type AdaptlyPostProgress,
  deletePost,
  isAdaptlyPostSetUp,
  listNewestDrafts,
  readPost,
  readStoredPost,
  type StoredAdaptlyPost,
} from "../vendors/adaptlypost.js";
import { isDraftMark } from "./draft-mark.js";

type LeavingPost = Extract<AdaptlyPostProgress, { state: "published" }> | { state: "waiting" };

const {
  cleanupBatchesPerRun,
  contentPosting: { lostDraft, publishArrivesWithinMs, unsureAfterMs },
} = engineConstants;

export async function deleteUnlessLeaving({
  adaptlyPostId,
  network,
}: Pick<HeldContentVersion, "adaptlyPostId" | "network">): Promise<LeavingPost | null> {
  const post = await readPost(adaptlyPostId, network);

  if (post?.state === "published") {
    return post;
  }

  const isWaiting =
    post?.state === "waiting" ||
    (post !== null && (await deletePost(adaptlyPostId)) === "publishing");

  return isWaiting ? { state: "waiting" } : null;
}

export async function deleteUnkeptDraft(adaptlyPostId: string, versionId: string): Promise<void> {
  await reportFailure(
    "content_draft_delete",
    async () => {
      if ((await repositories.contentVersion.findWithPost({ adaptlyPostId })) === null) {
        await deletePost(adaptlyPostId);
      }
    },
    { versionId },
  );
}

async function deleteLeftover(
  version: HeldContentVersion,
  isOfDeletedOrganization: boolean,
): Promise<void> {
  const { contentVersion } = repositories;
  const { adaptlyPostId, sendingSince } = version;
  const leaving = await deleteUnlessLeaving(version);

  if (leaving?.state === "published") {
    await contentVersion.markPosted(version, leaving);
    return;
  }

  const isStuck = isOfDeletedOrganization && Date.now() - Number(sendingSince) > unsureAfterMs;

  if (leaving === null || (isStuck && (await deletePost(adaptlyPostId)) === "deleted")) {
    await contentVersion.changeSending(version, { adaptlyPostId: null });
  }
}

export async function deleteLeftoverDrafts(deletedOrganizationId?: string): Promise<void> {
  const askedBefore = new Date(Date.now() - publishArrivesWithinMs);
  const isOfDeletedOrganization = deletedOrganizationId !== undefined;

  await forEachRow(
    async (page) =>
      repositories.contentVersion.listLeftover({
        ...page,
        askedBefore,
        organizationId: deletedOrganizationId,
      }),
    async (version) =>
      reportFailure(
        "content_draft_delete",
        () => deleteLeftover(version, isOfDeletedOrganization),
        { versionId: version.id },
      ),
  );
}

function isLost(post: StoredAdaptlyPost): boolean {
  const { changedAfterMs, createdAt, hasMore, isDraft, link, texts } = post;
  const isUntouched = !hasMore && changedAfterMs <= lostDraft.untouchedWithinMs;

  return (
    isDraft &&
    isUntouched &&
    texts.length > 0 &&
    texts.every((text) => isDraftMark({ link, text })) &&
    Date.now() - createdAt.getTime() > lostDraft.afterMs
  );
}

async function listLost(): Promise<Set<string>> {
  const lost = new Set<string>();
  let listed = 0;

  for (let batch = 0; batch < cleanupBatchesPerRun; batch += 1) {
    const { hasMore, posts } = await listNewestDrafts(listed);

    for (const { id } of posts.filter(isLost)) {
      lost.add(id);
    }

    if (!hasMore) {
      break;
    }

    listed += posts.length;
  }

  return lost;
}

async function deleteLost(adaptlyPostId: string): Promise<void> {
  if ((await repositories.contentVersion.findWithPost({ adaptlyPostId })) !== null) {
    return;
  }

  const post = await readStoredPost(adaptlyPostId);

  if (post !== null && isLost(post)) {
    await deletePost(adaptlyPostId);
  }
}

export async function deleteLostDrafts(): Promise<void> {
  if (!isAdaptlyPostSetUp()) {
    return;
  }

  await reportFailure("content_lost_drafts", async () => {
    for (const adaptlyPostId of await listLost()) {
      await reportFailure("content_draft_delete", () => deleteLost(adaptlyPostId), {
        adaptlyPostId,
      });
    }
  });
}
