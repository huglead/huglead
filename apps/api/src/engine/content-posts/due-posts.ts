import { repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { contentPostingService } from "../../services/index.js";
import { engineConstants } from "../constants.js";
import { reportFailure } from "../report-failure.js";

const { heldForMs } = engineConstants.contentPosting;
const PAGE_SIZE = 50;

const leavesWithinMs = heldForMs + time.FIVE_MINUTES;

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

    await Promise.all(
      posts.map(async (post) =>
        reportFailure("content_due_post", () => contentPostingService.leave(post), {
          postId: post.id,
        }),
      ),
    );

    after = posts.at(-1)?.id ?? after;
    listed = posts.length;
  }

  await repositories.contentPost.missOverdue(new Date(now.getTime() - heldForMs), now);
}
