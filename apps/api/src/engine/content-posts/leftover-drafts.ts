import { type HeldContentVersion, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { forEachRow } from "../each-row.js";
import { reportFailure } from "../report-failure.js";
import { type AdaptlyPostProgress, deletePost, readPost } from "../vendors/adaptlypost.js";

type LeavingPost = Extract<AdaptlyPostProgress, { state: "published" }> | { state: "waiting" };

const { publishArrivesWithinMs } = engineConstants.contentPosting;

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

async function deleteLeftover(version: HeldContentVersion): Promise<void> {
  const { contentVersion } = repositories;
  const leaving = await deleteUnlessLeaving(version);

  if (leaving === null) {
    await contentVersion.changeSending(version, { adaptlyPostId: null });
  } else if (leaving.state === "published") {
    await contentVersion.markPosted(version, leaving);
  }
}

export async function deleteLeftoverDrafts(organizationId?: string): Promise<void> {
  const askedBefore = new Date(Date.now() - publishArrivesWithinMs);

  await forEachRow(
    async (page) =>
      repositories.contentVersion.listLeftover({ ...page, askedBefore, organizationId }),
    async (version) =>
      reportFailure("content_draft_delete", () => deleteLeftover(version), {
        versionId: version.id,
      }),
  );
}
