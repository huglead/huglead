import { httpStatus } from "@huglead/shared/constants";
import type { Context, Hono } from "hono";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import type { FakePartOptions, UnipileFailure } from "./fake-unipile-part.js";

const MAX_COMMENTS_PER_PAGE = 100;

const CommentBodySchema = z.strictObject({ text: z.string().min(1) });

const CommentsQuerySchema = z.strictObject({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_COMMENTS_PER_PAGE).optional(),
  offset: z.string().optional(),
  sort_by: z.enum(["MOST_RECENT", "MOST_RELEVANT"]).default("MOST_RELEVANT"),
});

export interface FakePost {
  id: string;
  nativeId: string;
  takesComments: boolean;
}

export interface FakeComment {
  authorId: string;
  createdAt: string;
  id: string;
  postId: string;
  text: string;
}

export class FakePosts {
  public readonly comments: FakeComment[] = [];

  public readonly withHiddenComments = new Set<FakePost>();

  private readonly afterComment: Array<() => Promise<Response>> = [];

  private readonly options: FakePartOptions;

  private readonly posts = new Map<string, FakePost>();

  private readonly refusals: UnipileFailure[] = [];

  public constructor(app: Hono, options: FakePartOptions) {
    this.options = options;
    app.get("/v2/:accountId/posts/:postId", (c) => this.read(c));
    app.get("/v2/:accountId/posts/:postId/comments", (c) => this.listComments(c));
    app.post("/v2/:accountId/posts/:postId/comments", async (c) => this.comment(c));
  }

  public publish(nativeId: string): FakePost {
    const post = { id: `post_${randomUUID()}`, nativeId, takesComments: true };
    this.posts.set(nativeId, post);

    return post;
  }

  public nameAlso(post: FakePost, nativeId: string): void {
    this.posts.set(nativeId, post);
  }

  public remove(nativeId: string): void {
    this.posts.delete(nativeId);
  }

  public addComment(comment: Omit<FakeComment, "createdAt" | "id">): FakeComment {
    const added = {
      ...comment,
      createdAt: new Date().toISOString(),
      id: `comment_${randomUUID()}`,
    };
    this.comments.push(added);

    return added;
  }

  public loseNextAnswer(answer: () => Promise<Response>): void {
    this.afterComment.push(answer);
  }

  public refuseNextComment(failure: UnipileFailure): void {
    this.refusals.push(failure);
  }

  private refuseUnknownPost(c: Context): Response {
    return this.options.refuse(c, {
      status: httpStatus.NOT_FOUND,
      type: "provider/resource_not_found",
    });
  }

  private read(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const post = this.posts.get(c.req.param("postId") ?? "");

    return post === undefined
      ? this.refuseUnknownPost(c)
      : c.json({
          object: "Post",
          id: post.id,
          share_url: `https://www.linkedin.com/feed/update/urn:li:${post.nativeId}`,
          created_at: "2026-12-27T12:00:00.000Z",
          text: "How do you all handle invoices?",
          author: { id: "ACoAAB", public_identifier: "tobin", display_name: "Tobin" },
          permissions: {
            can_share: true,
            can_react: true,
            can_post_comments: post.takesComments,
          },
          comments_counter: this.commentsUnder(post).length,
          is_repost: false,
        });
  }

  private commentsUnder({ id }: FakePost): FakeComment[] {
    return this.comments.filter(({ postId }) => postId === id);
  }

  private postOf(c: Context): FakePost | undefined {
    return [...this.posts.values()].find(({ id }) => id === c.req.param("postId"));
  }

  private async comment(c: Context): Promise<Response> {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const refusal = this.refusals.shift();

    if (refusal !== undefined) {
      return this.options.refuse(c, refusal);
    }

    const post = this.postOf(c);

    if (post === undefined) {
      return this.refuseUnknownPost(c);
    }

    const body = CommentBodySchema.safeParse(await c.req.json());

    if (!body.success || !post.takesComments) {
      return this.options.refuse(c, {
        status: httpStatus.BAD_REQUEST,
        type: "api/invalid_parameters",
      });
    }

    const { text } = body.data;
    const { createdAt, id } = this.addComment({
      authorId: account.user_id,
      postId: post.id,
      text,
    });
    const lost = this.afterComment.shift();

    return lost === undefined
      ? c.json(
          {
            object: "Comment",
            id,
            thread_id: `thread_${id}`,
            author: { id: account.user_id, display_name: account.name },
            created_at: createdAt,
            text,
          },
          httpStatus.CREATED,
        )
      : lost();
  }

  private listComments(c: Context): Response {
    const account = this.options.accountIn(c);

    if (account instanceof Response) {
      return account;
    }

    const query = CommentsQuerySchema.safeParse(c.req.query());
    const post = this.postOf(c);

    if (!query.success) {
      return this.options.refuse(c, {
        status: httpStatus.BAD_REQUEST,
        type: "api/invalid_parameters",
      });
    }

    if (post === undefined || this.withHiddenComments.has(post)) {
      return this.refuseUnknownPost(c);
    }

    const comments = this.commentsUnder(post).map(({ authorId, createdAt, id, text }) => ({
      object: "Comment",
      id,
      attachments: [],
      author: { id: authorId },
      can_react: true,
      can_reply: true,
      created_at: createdAt,
      is_sender: authorId === account.user_id,
      reactions_counter: [],
      reply_counter: 0,
      text,
    }));

    return this.options.page(
      c,
      query.data.sort_by === "MOST_RECENT" ? comments.toReversed() : comments,
      "Comments",
    );
  }
}
