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

const SITES: Record<FakePlatform, string> = {
  LINKEDIN: "https://www.linkedin.com/feed/update",
  TWITTER: "https://x.com/i/status",
  YOUTUBE: "https://youtu.be",
};

type Refusal = readonly [code: string, words: string];

const DISCONNECTED: Refusal = ["ACCOUNT_DISCONNECTED", "This account needs to be connected again."];

export interface FakePost {
  accountId: string;
  errorMessage: string | null;
  id: string;
  link: string | null;
  platform: FakePlatform;
  postUrl: string | null;
  publishedAt: string | null;
  status: "COMPLETED" | "DRAFT" | "FAILED" | "PENDING";
  text: string;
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
    id,
    platforms: [
      {
        connectionId: accountId,
        errorMessage: errorMessage ?? undefined,
        id: `${id}-${platform}`,
        platform,
        postUrl: postUrl ?? undefined,
        publishedAt: publishedAt ?? undefined,
        status: ENTRY_STATUS[status],
      },
    ],
    status,
    text,
    timezone: "UTC",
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
    const stored: FakePost = {
      errorMessage: null,
      id: randomUUID(),
      link: null,
      postUrl: null,
      publishedAt: null,
      status: "DRAFT",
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
