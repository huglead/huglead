import type { SentFacts } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { containsLink } from "@huglead/shared/utils";
import * as z from "zod";
import { JsonTextSchema } from "../../lib/json-text.js";
import {
  accountPath,
  asOneLine,
  findInList,
  likenessOfText,
  ListedDateSchema,
  ProviderIdSchema,
  type TextSearch,
  UNCACHED,
} from "./unipile-list.js";
import { askUnipile, callUnipile, UnipileError } from "./unipile.js";

const ACTION_TIMEOUT_MS = time.THIRTY_SECONDS;
const COMMENTS_PER_PAGE = 20;
const POSTS_READ = 10;
const LIKE = "linkedin_like";

const PostSchema = z
  .object({
    id: z.string().min(1).max(1000),
    author: z.object({ id: z.string().nullish() }).nullish(),
    created_at: ListedDateSchema.nullish().catch(null),
    is_repost: z.boolean().nullish(),
    permissions: z.object({ can_post_comments: z.boolean(), can_react: z.boolean().nullish() }),
    share_url: z.string().nullish().catch(null),
    text: z.string().nullish().catch(null),
    user_reacted: z.union([z.boolean(), z.string()]).nullish(),
  })
  .transform((post) => ({
    authorId: post.author?.id ?? null,
    createdAt: post.created_at ?? null,
    id: post.id,
    isLiked: Boolean(post.user_reacted),
    isRepost: post.is_repost ?? false,
    shareUrl: post.share_url ?? "",
    takesComments: post.permissions.can_post_comments,
    takesReactions: post.permissions.can_react ?? false,
    text: post.text ?? "",
  }));

const PostsSchema = z.object({ data: z.array(PostSchema) });

const CommentSchema = JsonTextSchema.pipe(z.object({ id: ProviderIdSchema }));

const ListedCommentSchema = z.object({
  id: ProviderIdSchema,
  created_at: ListedDateSchema.nullish().catch(null),
  is_sender: z.boolean(),
  text: z.string().nullish(),
});

export type LinkedinPost = z.infer<typeof PostSchema>;

interface OwnCommentSearch extends TextSearch {
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
}

function commentsPath(accountId: string, postId: string): string {
  return accountPath(accountId, `/posts/${encodeURIComponent(postId)}/comments`);
}

function factsOf(unipileMessageId: string | null = null): SentFacts {
  return { messageId: null, sentFrom: null, threadId: null, unipileMessageId };
}

export async function readPost(accountId: string, postId: string): Promise<LinkedinPost> {
  return callUnipile(
    {
      headers: UNCACHED,
      method: "GET",
      operation: "linkedin_post",
      path: accountPath(accountId, `/posts/${encodeURIComponent(postId)}`),
    },
    PostSchema,
  );
}

export async function listPostsOf(accountId: string, personId: string): Promise<LinkedinPost[]> {
  const params = new URLSearchParams({ limit: String(POSTS_READ) });
  const { data } = await callUnipile(
    {
      headers: UNCACHED,
      method: "GET",
      operation: "linkedin_posts",
      path: accountPath(
        accountId,
        `/users/${encodeURIComponent(personId)}/posts?${params.toString()}`,
      ),
    },
    PostsSchema,
  );

  return data;
}

export async function likePost(accountId: string, postId: string): Promise<void> {
  await askUnipile({
    body: { reaction: LIKE },
    method: "POST",
    operation: "post_like",
    path: accountPath(accountId, `/posts/${encodeURIComponent(postId)}/reactions`),
    timeoutMs: ACTION_TIMEOUT_MS,
  });
}

export async function addComment(
  accountId: string,
  postId: string,
  text: string,
): Promise<SentFacts> {
  const operation = "comment_add";
  const answer = await askUnipile({
    body: { text },
    method: "POST",
    operation,
    path: commentsPath(accountId, postId),
    timeoutMs: ACTION_TIMEOUT_MS,
  });

  if (answer.status !== httpStatus.CREATED) {
    throw new UnipileError(`Unipile ${operation} didn't say that the comment was posted`, {
      status: answer.status,
    });
  }

  const comment = CommentSchema.safeParse(answer.text);
  return factsOf(comment.data?.id);
}

export function withoutLinks(text: string): string {
  return asOneLine(text)
    .split(" ")
    .filter((word) => !containsLink(word))
    .join(" ");
}

export async function findOwnComment(
  accountId: string,
  postId: string,
  { isTaken, since, ...wanted }: OwnCommentSearch,
): Promise<SentFacts | null> {
  const isTooOld = ({ created_at: createdAt }: z.infer<typeof ListedCommentSchema>) =>
    !!createdAt && createdAt <= since;

  const comment = await findInList(
    {
      isTooOld,
      itemSchema: ListedCommentSchema,
      itemsPerPage: COMMENTS_PER_PAGE,
      operation: "post_comments",
      path: commentsPath(accountId, postId),
      query: { sort_by: "MOST_RECENT" },
    },
    async (listed) => {
      const listedText = listed.text ?? "";
      const isSame = asOneLine(listedText) === asOneLine(wanted.text);

      if (
        !listed.is_sender ||
        (!isSame && isTooOld(listed)) ||
        (await isTaken(factsOf(listed.id)))
      ) {
        return "other";
      }

      return likenessOfText(listedText, wanted, withoutLinks);
    },
  );

  return comment === null ? null : factsOf(comment.id);
}
