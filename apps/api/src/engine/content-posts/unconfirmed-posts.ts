import { ContentSendState, repositories } from "@huglead/db";
import { engineConstants } from "../constants.js";
import { enqueueTogether, MAX_MESSAGES_PER_BATCH } from "../enqueue.js";

const { confirmedWithinMs } = engineConstants.contentPosting;

async function checkEach(state: "sending" | "unsure", sendingBefore: Date): Promise<void> {
  let after = "";
  let listed = MAX_MESSAGES_PER_BATCH;

  while (listed === MAX_MESSAGES_PER_BATCH) {
    const versions = await repositories.contentVersion.listUnconfirmed({
      after,
      limit: MAX_MESSAGES_PER_BATCH,
      sendingBefore,
      state,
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

export async function checkUnconfirmedPosts(now: Date = new Date()): Promise<void> {
  const sendingBefore = new Date(now.getTime() - confirmedWithinMs);

  await repositories.contentPost.decideUndecided(sendingBefore);
  await checkEach(ContentSendState.sending, sendingBefore);
}

export async function checkUnsurePosts(now: Date = new Date()): Promise<void> {
  await checkEach(ContentSendState.unsure, now);
}
