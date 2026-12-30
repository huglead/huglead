import { engineConstants } from "../constants.js";
import { isAccountConfirmed, ownRead, type OwnQuery } from "../own-read.js";
import type { OwnSpec } from "../profile/own-searches.js";
import { unlessRefused } from "../read-refused.js";
import type { NewSignal, PollResult } from "./adapter.js";
import { describeEngagement, ownExternalId } from "./engagement.js";
import {
  isNewerPost,
  OptionalPostIdSchema,
  toXSignal,
  type XPost,
  type XSearch,
} from "./x-post.js";
import { searchSocialData } from "./x-socialdata.js";

type MentionsQuery = OwnQuery<OwnSpec<"own_mentions">>;

interface MentionsRead {
  hasMore: boolean;
  posts: XPost[];
}

const MAX_PAGES = 3;

function mentionSignals(post: XPost, { productId, xHandle }: MentionsQuery["spec"]): NewSignal[] {
  const isReply = post.parentHandle?.toLowerCase() === xHandle;

  if (!isReply && !new RegExp(`@${xHandle}(?!\\w)`, "i").test(post.text)) {
    return [];
  }

  const action = isReply ? "reply" : "mention";
  const did = isReply ? `Replied to @${xHandle} on X` : `Mentioned @${xHandle} on X`;

  return [
    {
      ...toXSignal(post, "engaging_own"),
      externalId: ownExternalId(`${action}:${xHandle}:${post.id}`, productId),
      text: describeEngagement({ did, words: post.text }),
    },
  ];
}

async function readMentions(query: MentionsQuery, search: XSearch): Promise<MentionsRead | null> {
  const posts: XPost[] = [];
  let pageCursor: string | null = null;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const answer = await unlessRefused(async () =>
      ownRead(
        query,
        {
          maxCostMicros: engineConstants.ownAccounts.mentionsMaxCostMicros,
          provider: "socialdata",
        },
        async (recordUsage) => searchSocialData(search, pageCursor, recordUsage),
      ),
    );

    if (answer === null) {
      return page === 1 ? null : { hasMore: true, posts };
    }

    posts.push(...answer.posts);
    pageCursor = answer.posts.length === 0 ? null : answer.nextCursor;

    if (pageCursor === null) {
      break;
    }
  }

  return { hasMore: pageCursor !== null, posts };
}

export async function pollOwnMentions(
  query: MentionsQuery,
  since: Date,
): Promise<Pick<PollResult, "cursor" | "signals">> {
  const { cursor, id: queryId, spec } = query;

  if (!(await isAccountConfirmed(query))) {
    return { cursor, signals: [] };
  }

  const { xHandle } = spec;
  const newestId = OptionalPostIdSchema.parse(cursor);
  const firstLook = new Date(Date.now() - engineConstants.firstLookBackMs.x);
  const mentions = await readMentions(query, {
    newestId,
    since: newestId === null ? firstLook : since,
    words: `(@${xHandle} OR to:${xHandle}) -from:${xHandle}`,
  });

  if (mentions === null) {
    return { cursor, signals: [] };
  }

  const { hasMore, posts } = mentions;
  const newPosts = posts.filter(({ id }) => isNewerPost(id, newestId));
  const signals = newPosts.flatMap((post) => mentionSignals(post, spec));

  console.log(
    JSON.stringify({
      message: "mentions_read",
      queryId,
      read: posts.length,
      kept: signals.length,
      hasMore,
    }),
  );

  return {
    cursor: newPosts.reduce((newest, { id }) => (isNewerPost(id, newest) ? id : newest), newestId),
    signals,
  };
}
