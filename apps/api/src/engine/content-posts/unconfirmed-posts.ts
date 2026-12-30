import { repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { enqueueTogether, MAX_MESSAGES_PER_BATCH } from "../enqueue.js";

const { confirmedWithinMs } = engineConstants.contentPosting;

export async function checkUnconfirmedPosts(now: Date = new Date()): Promise<void> {
  const sendingBefore = new Date(now.getTime() - confirmedWithinMs);
  let after = "";
  let listed = MAX_MESSAGES_PER_BATCH;

  await repositories.contentPost.decideUndecided(sendingBefore);

  while (listed === MAX_MESSAGES_PER_BATCH) {
    const versions = await repositories.contentVersion.listUnconfirmed({
      after,
      limit: MAX_MESSAGES_PER_BATCH,
      sendingBefore,
    });
    await enqueueTogether(
      versions.map(({ id: versionId, publishAskedAt }) => ({
        body: { type: publishAskedAt === null ? "content.send" : "content.look", versionId },
      })),
    );
    after = versions.at(-1)?.id ?? after;
    listed = versions.length;
  }
}
