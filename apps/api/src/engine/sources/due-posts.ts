import type { SignalQuery } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { reportError } from "../../lib/error-reporting.js";
import type { NewSignal, PollResult } from "./adapter.js";
import type { CompetitorPost, PostEngagers } from "./linkedin-engager.js";

export const POST_MIN_AGE_MS = 2 * time.ONE_DAY;
const POST_MAX_AGE_MS = time.ONE_WEEK;
const MAX_POSTS_PER_POLL = 10;

const PublishedAtCursorSchema = z.iso
  .datetime()
  .transform((value) => new Date(value))
  .nullable()
  .catch(null);

export interface ReadPost {
  engagers: PostEngagers;
  isLast?: boolean;
  signals: NewSignal[];
}

type PostTurn = "due" | "reposted" | "too_new" | "too_old" | "read_before";

interface Read {
  at: number;
  readUpTo: Date | null;
}

export function turnsOf<Post extends CompetitorPost>(
  posts: readonly Post[],
  { at, readUpTo }: Read,
): Record<string, Post[]> {
  const latest = new Date(at - POST_MIN_AGE_MS);
  const earliest = new Date(at - POST_MAX_AGE_MS);

  const turnOf = ({ postedAt: { timestamp }, repostedBy }: Post): PostTurn => {
    if (repostedBy !== undefined && repostedBy !== null) {
      return "reposted";
    }

    if (timestamp > latest) {
      return "too_new";
    }

    if (timestamp < earliest) {
      return "too_old";
    }

    return readUpTo !== null && timestamp <= readUpTo ? "read_before" : "due";
  };

  return Object.fromEntries(Map.groupBy(posts, turnOf));
}

export function countsOf(groups: Record<string, readonly unknown[]>): Record<string, number> {
  return Object.fromEntries(Object.entries(groups).map(([why, { length }]) => [why, length]));
}

function oldestFirst(left: CompetitorPost, right: CompetitorPost): number {
  return left.postedAt.timestamp.getTime() - right.postedAt.timestamp.getTime();
}

export async function readDuePosts<Post extends CompetitorPost>(
  query: Pick<SignalQuery, "cursor" | "id">,
  posts: readonly Post[],
  readEngagers: (post: Post) => Promise<ReadPost | null>,
  chooseOnTopic?: (due: readonly Post[]) => Promise<ReadonlySet<Post>>,
): Promise<Pick<PollResult, "cursor" | "signals">> {
  const readUpTo = PublishedAtCursorSchema.parse(query.cursor);
  const { due: unsorted = [], ...skipped } = turnsOf(posts, { at: Date.now(), readUpTo });
  const due = unsorted.toSorted(oldestFirst);
  const onTopic = await chooseOnTopic?.(due);
  const signals: NewSignal[] = [];
  const listed = { comments: 0, reactions: 0 };
  let { cursor } = query;
  let finishedPosts = 0;
  let hasRoom = true;
  let offTopic = 0;

  for (const post of due) {
    if (onTopic?.has(post) === false) {
      cursor = post.postedAt.timestamp.toISOString();
      offTopic += 1;
      continue;
    }

    if (!hasRoom) {
      break;
    }

    let read: ReadPost | null;

    try {
      read = await readEngagers(post);
    } catch (err) {
      if (finishedPosts === 0) {
        throw err;
      }

      reportError(err, {
        extra: { phase: "linkedin_next_post", queryId: query.id, finishedPosts },
      });
      break;
    }

    if (read === null) {
      break;
    }

    signals.push(...read.signals);
    listed.comments += read.engagers.comments.length;
    listed.reactions += read.engagers.reactions.length;
    cursor = post.postedAt.timestamp.toISOString();
    finishedPosts += 1;
    hasRoom = read.isLast !== true && finishedPosts < MAX_POSTS_PER_POLL;
  }

  console.log(
    JSON.stringify({
      message: "posts_read",
      queryId: query.id,
      found: posts.length,
      read: finishedPosts,
      skipped: {
        ...countsOf(skipped),
        ...(onTopic !== undefined && { off_topic: offTopic }),
        left_for_next_time: due.length - offTopic - finishedPosts,
      },
      ...listed,
      people: signals.length,
    }),
  );

  return { cursor, signals };
}
