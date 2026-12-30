import { type DueContentPost, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { isFeatureOn } from "../../lib/feature-flags.js";
import { contentPostingService } from "../../services/index.js";
import { engineConstants } from "../constants.js";
import { reportFailure } from "../report-failure.js";

const { heldForMs } = engineConstants.contentPosting;
const PAGE_SIZE = 50;

// Whoever turns free content on again in the last minutes of a post's hour still sees it leave: the
// next run comes up to five minutes later.
const leavesWithinMs = heldForMs + time.FIVE_MINUTES;

async function leaveIfOn(posts: readonly DueContentPost[]): Promise<void> {
  const people = [...new Set(posts.map(({ scheduledById }) => scheduledById))];
  const answers = await Promise.all(
    people.map(async (userId) => ((await isFeatureOn("free-content", userId)) ? userId : null)),
  );

  await Promise.all(
    posts
      .filter(({ scheduledById }) => answers.includes(scheduledById))
      .map(async (post) =>
        reportFailure("content_due_post", () => contentPostingService.leave(post), {
          postId: post.id,
        }),
      ),
  );
}

export async function sendDuePosts(now: Date = new Date()): Promise<void> {
  const dueAfter = new Date(now.getTime() - leavesWithinMs);
  let after = "";
  let listed = PAGE_SIZE;

  while (listed === PAGE_SIZE) {
    const posts = await repositories.contentPost.listDue({
      after,
      dueAfter,
      dueUntil: now,
      limit: PAGE_SIZE,
    });
    await leaveIfOn(posts);
    after = posts.at(-1)?.id ?? after;
    listed = posts.length;
  }

  await repositories.contentPost.missOverdue(new Date(now.getTime() - heldForMs), now);
}
