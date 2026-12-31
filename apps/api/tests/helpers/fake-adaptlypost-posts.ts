import { httpStatus } from "@huglead/shared/constants";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import type { FakeAdaptlyAccount, FakePlatform } from "./fake-adaptlypost.js";

const DraftBodySchema = z.strictObject({
  accountIds: z.array(z.string()).length(1),
  contentType: z.literal("TEXT"),
  linkedinConfigs: z
    .array(z.strictObject({ connectionId: z.string(), link: z.url().max(2048) }))
    .optional(),
  saveAsDraft: z.boolean().optional(),
  text: z.string(),
  timezone: z.string().min(1),
});

const PublishBodySchema = z.strictObject({
  publishNow: z.literal(true),
  timezone: z.string().min(1),
});

const EditBodySchema = z.strictObject({ text: z.string() });

const StatusSchema = z.enum(["COMPLETED", "DRAFT", "FAILED", "PENDING"]);

const ListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  sortOrder: z.enum(["NEWEST", "OLDEST"]).default("NEWEST"),
  statuses: StatusSchema.optional(),
});

const SITES: Record<FakePlatform, string> = {
  LINKEDIN: "https://www.linkedin.com/feed/update",
  TWITTER: "https://x.com/i/status",
  YOUTUBE: "https://youtu.be",
};

type Refusal = readonly [code: string, words: string];

const DISCONNECTED: Refusal = ["ACCOUNT_DISCONNECTED", "This account needs to be connected again."];

export interface FakePost {
  accountId: string;
  createdAt: string;
  entry: Record<string, unknown>;
  errorMessage: string | null;
  id: string;
  link: string | null;
  more: Record<string, unknown>;
  platform: FakePlatform;
  postUrl: string | null;
  publishedAt: string | null;
  status: z.infer<typeof StatusSchema>;
  text: string;
  updatedAt: string;
}

export type FakeRefusals = Partial<Record<FakePlatform, string>>;

const ENTRY_STATUS = {
  COMPLETED: "PUBLISHED",
  DRAFT: "PENDING",
  FAILED: "FAILED",
  PENDING: "PUBLISHING",
} as const satisfies Record<FakePost["status"], string>;

export function refusedByFake(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  issue?: string,
): Response {
  const issues = issue === undefined ? undefined : [{ code, message: issue, severity: "ERROR" }];
  const error = issue === undefined ? code : "post_validation_failed";
  return c.json({ code: error, error, issues, message: issue ?? code, statusCode: status }, status);
}

export function toAnsweredPost(post: FakePost): object {
  const { accountId, errorMessage, id, platform, postUrl, publishedAt, status, text } = post;

  return {
    contentType: "TEXT",
    createdAt: post.createdAt,
    id,
    labels: [],
    mediaRetained: false,
    mediaUrls: [],
    platforms: [
      {
        accountName: "Ada Lovelace",
        connectionId: accountId,
        createdAt: post.createdAt,
        editableFields: [],
        errorMessage: errorMessage ?? undefined,
        id: `${id}-${platform}`,
        linkedinLink: post.link ?? undefined,
        mediaOverrideUrls: [],
        mediaUrls: [],
        platform,
        postUrl: postUrl ?? undefined,
        publishedAt: publishedAt ?? undefined,
        redditTarget: "PROFILE",
        status: ENTRY_STATUS[status],
        text,
        threadReplies: [],
        threadReplyMediaUrls: [],
        twitterKeepLinks: false,
        updatedAt: post.updatedAt,
        wordpressStatus: "publish",
        ...post.entry,
      },
    ],
    status,
    text,
    timezone: "UTC",
    updatedAt: post.updatedAt,
    userId: "user-1",
    ...post.more,
  };
}

export class FakeAdaptlyPosts {
  public readonly app = new Hono();

  public readonly forgottenAccounts = new Set<string>();

  public readonly live: FakePost[] = [];

  public readonly stored = new Map<string, FakePost>();

  public needsApproval = false;

  public constructor(private readonly accounts: ReadonlyMap<string, FakeAdaptlyAccount>) {
    this.app.onError((err) => {
      throw err;
    });
    this.app.post("/", async (c) => this.create(c));
    this.app.get("/", (c) => this.list(c));
    this.app.patch("/:id", async (c) => this.edit(c, c.req.param("id")));
    this.app.get("/:id", (c) => {
      const post = this.stored.get(c.req.param("id"));

      if (post === undefined) {
        return this.missing(c);
      }

      const answer = toAnsweredPost(post);
      const isForgotten = this.forgottenAccounts.has(post.accountId);
      return c.json(isForgotten ? { ...answer, platforms: [] } : answer);
    });
    this.app.post("/:id/publish", async (c) => this.publish(c, c.req.param("id")));
    this.app.delete("/:id", (c) => this.remove(c, c.req.param("id")));
  }

  public store(
    post: Pick<FakePost, "accountId" | "platform" | "text"> & Partial<FakePost>,
  ): FakePost {
    const now = new Date().toISOString();
    const stored: FakePost = {
      createdAt: now,
      entry: {},
      errorMessage: null,
      id: randomUUID(),
      link: null,
      more: {},
      postUrl: null,
      publishedAt: null,
      status: "DRAFT",
      updatedAt: now,
      ...post,
    };
    this.stored.set(stored.id, stored);

    return stored;
  }

  public finish(refusals: FakeRefusals = {}): FakePost[] {
    const waiting = [...this.stored.values()].filter(({ status }) => status === "PENDING");

    for (const post of waiting) {
      const refusal = refusals[post.platform];

      if (refusal === undefined) {
        post.status = "COMPLETED";
        post.postUrl = `${SITES[post.platform]}/${String(this.live.length + 1)}`;
        post.publishedAt = new Date().toISOString();
        this.live.push({ ...post });
      } else {
        post.status = "FAILED";
        post.errorMessage = refusal;
      }
    }

    return waiting;
  }

  private missing(c: Context): Response {
    return refusedByFake(c, httpStatus.NOT_FOUND, "not_found");
  }

  private async create(c: Context): Promise<Response> {
    const { data: body } = DraftBodySchema.safeParse(await c.req.json());
    const account = this.accounts.get(body?.accountIds[0] ?? "");
    const [config] = body?.linkedinConfigs ?? [];

    if (body === undefined || account === undefined) {
      return refusedByFake(c, httpStatus.BAD_REQUEST, "bad_request");
    }

    if (config !== undefined && config.connectionId !== account.id) {
      return refusedByFake(c, httpStatus.BAD_REQUEST, "bad_request");
    }

    if (account.status !== "active") {
      return refusedByFake(c, httpStatus.BAD_REQUEST, ...DISCONNECTED);
    }

    const post = this.store({
      accountId: account.id,
      link: config?.link ?? null,
      platform: account.platform,
      status: body.saveAsDraft === true ? "DRAFT" : "PENDING",
      text: body.text,
    });

    return c.json(
      { isScheduled: false, postId: post.id, queuedPlatforms: [], skippedPlatforms: [] },
      httpStatus.CREATED,
    );
  }

  private list(c: Context): Response {
    const { data: query } = ListQuerySchema.safeParse(c.req.query());

    if (query === undefined) {
      return refusedByFake(c, httpStatus.BAD_REQUEST, "bad_request");
    }

    const { limit, offset, sortOrder, statuses = null } = query;
    const oldestFirst = [...this.stored.values()]
      .filter(({ status }) => statuses === null || status === statuses)
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
    const found = sortOrder === "OLDEST" ? oldestFirst : oldestFirst.toReversed();
    const posts = found.slice(offset, offset + limit).map(toAnsweredPost);

    return c.json({ hasMore: offset + limit < found.length, posts, total: found.length });
  }

  private async edit(c: Context, id: string): Promise<Response> {
    const { data: body } = EditBodySchema.safeParse(await c.req.json());
    const post = this.stored.get(id);

    if (post === undefined) {
      return this.missing(c);
    }

    if (body === undefined || (post.status !== "DRAFT" && post.status !== "FAILED")) {
      return refusedByFake(c, httpStatus.BAD_REQUEST, "bad_request");
    }

    Object.assign(post, {
      errorMessage: null,
      status: "DRAFT",
      text: body.text,
      updatedAt: new Date().toISOString(),
    });

    return c.json(toAnsweredPost(post));
  }

  private async publish(c: Context, id: string): Promise<Response> {
    const { success } = PublishBodySchema.safeParse(await c.req.json());
    const post = this.stored.get(id);

    if (post === undefined) {
      return this.missing(c);
    }

    if (!success || post.status !== "DRAFT") {
      return refusedByFake(c, httpStatus.BAD_REQUEST, "bad_request");
    }

    const problem = this.problemOf(this.accounts.get(post.accountId), post.text);

    if (problem !== null) {
      return refusedByFake(c, httpStatus.BAD_REQUEST, ...problem);
    }

    if (!this.needsApproval) {
      post.status = "PENDING";
    }

    return c.json(
      {
        awaitingApproval: this.needsApproval,
        isScheduled: false,
        postId: id,
        queuedPlatforms: this.needsApproval ? [] : [post.platform],
      },
      httpStatus.CREATED,
    );
  }

  private problemOf(account: FakeAdaptlyAccount | undefined, text: string): Refusal | null {
    if (account?.status !== "active") {
      return DISCONNECTED;
    }

    return account.platform === "TWITTER" && text.length > 280
      ? ["TEXT_TOO_LONG", "The text is too long for X."]
      : null;
  }

  private remove(c: Context, id: string): Response {
    const post = this.stored.get(id);

    if (post === undefined) {
      return this.missing(c);
    }

    if (post.status === "PENDING" && !this.forgottenAccounts.has(post.accountId)) {
      return refusedByFake(c, httpStatus.CONFLICT, "post_is_publishing");
    }

    this.stored.delete(id);
    return c.json({ deleted: true });
  }
}
