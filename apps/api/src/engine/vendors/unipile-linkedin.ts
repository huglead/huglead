import type { SentFacts } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { containsLink } from "@huglead/shared/utils";
import * as z from "zod";
import { JsonTextSchema } from "../../lib/json-text.js";
import {
  accountPath,
  asOneLine,
  findInList,
  ListedDateSchema,
  ProviderIdSchema,
  UNCACHED,
} from "./unipile-list.js";
import { askUnipile, callUnipile, UnipileError } from "./unipile.js";

const COMMENT_TIMEOUT_MS = time.THIRTY_SECONDS;
const COMMENTS_PER_PAGE = 20;
const POST_GONE = "provider/resource_not_found";

const PostSchema = z
  .object({
    id: z.string().min(1).max(1000),
    permissions: z.object({ can_post_comments: z.boolean() }),
  })
  .transform(({ id, permissions }) => ({ id, takesComments: permissions.can_post_comments }));

const CommentSchema = JsonTextSchema.pipe(z.object({ id: ProviderIdSchema }));

const ListedCommentSchema = z.object({
  id: ProviderIdSchema,
  created_at: ListedDateSchema.nullish().catch(null),
  is_sender: z.boolean(),
  text: z.string().nullish(),
});

export type LinkedinPost = z.infer<typeof PostSchema>;

interface OwnCommentSearch {
  isTaken: (facts: SentFacts) => Promise<boolean>;
  since: Date;
  text: string;
}

function commentsPath(accountId: string, postId: string): string {
  return accountPath(accountId, `/posts/${encodeURIComponent(postId)}/comments`);
}

function factsOf(unipileMessageId: string | null = null): SentFacts {
  return { messageId: null, sentFrom: null, threadId: null, unipileMessageId };
}

export function isPostGone(err: unknown): boolean {
  return (
    err instanceof UnipileError && err.status === httpStatus.NOT_FOUND && err.type === POST_GONE
  );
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
    timeoutMs: COMMENT_TIMEOUT_MS,
  });

  if (answer.status !== httpStatus.CREATED) {
    throw new UnipileError(`Unipile ${operation} didn't say that the comment was posted`, {
      status: answer.status,
    });
  }

  const comment = CommentSchema.safeParse(answer.text);
  return factsOf(comment.data?.id);
}

function withoutLinks(text: string): string {
  return asOneLine(text)
    .split(" ")
    .filter((word) => !containsLink(word))
    .join(" ");
}

export async function findOwnComment(
  accountId: string,
  postId: string,
  { isTaken, since, text }: OwnCommentSearch,
): Promise<SentFacts | null> {
  const wanted = asOneLine(text);
  const wantedWords = withoutLinks(text);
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
      const isSame = asOneLine(listedText) === wanted;

      if (
        !listed.is_sender ||
        (!isSame && isTooOld(listed)) ||
        (await isTaken(factsOf(listed.id)))
      ) {
        return "other";
      }

      return isSame || (wantedWords !== "" && withoutLinks(listedText) === wantedWords)
        ? "same"
        : "unclear";
    },
  );

  return comment === null ? null : factsOf(comment.id);
}
