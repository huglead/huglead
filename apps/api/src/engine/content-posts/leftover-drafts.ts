import {
  type ContentOldPostWithNetwork,
  ContentSendState,
  type HeldContentVersion,
  repositories,
} from "@huglead/db";
import { engineConstants } from "../constants.js";
import { forEachRow } from "../each-row.js";
import { reportFailure } from "../report-failure.js";
import { type AdaptlyPostProgress, deletePost, readPost } from "../vendors/adaptlypost.js";

type LeavingPost = Extract<AdaptlyPostProgress, { state: "published" }> | { state: "waiting" };

const {
  contentPosting: { publishArrivesWithinMs, unsureAfterMs },
  contentWriting: { discardedForMs },
} = engineConstants;

async function deleteUnlessLeaving({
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

async function deleteLeftover(
  version: HeldContentVersion,
  isOfDeletedOrganization: boolean,
): Promise<void> {
  const { contentVersion } = repositories;
  const { adaptlyPostId, sendingSince, state } = version;
  const leaving = await deleteUnlessLeaving(version);

  if (leaving?.state === "published") {
    await contentVersion.markPosted(version, leaving);
    return;
  }

  const isOver = state === ContentSendState.failed || state === ContentSendState.idle;
  const isStuck = isOfDeletedOrganization && Date.now() - Number(sendingSince) > unsureAfterMs;

  if (
    leaving === null ||
    ((isOver || isStuck) && (await deletePost(adaptlyPostId)) === "deleted")
  ) {
    await contentVersion.changeSending(version, { adaptlyPostId: null });
  }
}

async function deleteOldPost({
  id,
  version: { network },
}: ContentOldPostWithNetwork): Promise<void> {
  const isPublished = (await readPost(id, network))?.state === "published";

  if (isPublished || (await deletePost(id)) === "deleted") {
    await repositories.contentOldPost.deleteById(id);
  }
}

export async function deleteLeftoverDrafts(deletedOrganizationId?: string): Promise<void> {
  const askedBefore = new Date(Date.now() - publishArrivesWithinMs);
  const discardedBefore = new Date(Date.now() - discardedForMs);
  const isOfDeletedOrganization = deletedOrganizationId !== undefined;

  await forEachRow(
    async (page) =>
      repositories.contentVersion.listLeftover({
        ...page,
        askedBefore,
        discardedBefore,
        organizationId: deletedOrganizationId,
      }),
    async (version) =>
      reportFailure(
        "content_draft_delete",
        () => deleteLeftover(version, isOfDeletedOrganization),
        { versionId: version.id },
      ),
  );
  await forEachRow(
    async (page) =>
      repositories.contentOldPost.listUnwanted({
        ...page,
        discardedBefore,
        organizationId: deletedOrganizationId,
      }),
    async (post) =>
      reportFailure("content_draft_delete", () => deleteOldPost(post), {
        versionId: post.versionId,
      }),
  );
}
