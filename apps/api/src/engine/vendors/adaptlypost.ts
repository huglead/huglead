import { timeoutSignal } from "@huglead/async-utils";
import { type ContentAccountFacts, ContentAccountStatus, ContentNetwork } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../../env.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { cleanUntrustedText } from "../untrusted-text.js";
import { parseWebUrl } from "../web-url.js";
import { fitsInHeader, numericHeader } from "./vendor-request.js";

const BASE_URL = "https://post.adaptlypost.com/post/api/v1";
const LOGIN_ORIGIN = "https://auth.adaptlypost.com";
const TIMEOUT_MS = time.TEN_SECONDS;
const LINK_LIFETIME_MS = time.ONE_HOUR + time.FIVE_MINUTES;

const PLATFORMS = {
  [ContentNetwork.linkedin]: "LINKEDIN",
  [ContentNetwork.x]: "TWITTER",
} as const satisfies Record<ContentNetwork, string>;

const MAX_DETAIL_LENGTH = 200;
const DRAFTS_PER_PAGE = 100;

const DetailSchema = z
  .string()
  .nullish()
  .catch(null)
  .transform((words) => cleanUntrustedText(words ?? "", MAX_DETAIL_LENGTH) || null);

const ErrorSchema = z
  .object({
    code: z.string().max(100).nullable().catch(null),
    issues: z
      .array(z.object({ message: DetailSchema, severity: z.string().optional() }))
      .catch([])
      .transform((issues) => issues.find(({ severity }) => severity !== "WARNING")?.message),
    message: z.preprocess((message) => [message].flat()[0], DetailSchema),
  })
  .catch({ code: null, issues: undefined, message: null })
  .transform(({ code, issues, message }) => ({ code, detail: issues ?? message }));

const NameSchema = z
  .string()
  .trim()
  .nullish()
  .catch(null)
  .transform((name) => name || null);

const AccountSchema = z
  .object({
    displayName: NameSchema,
    id: z.string().min(1),
    platform: z.string(),
    status: z.string(),
    supportsLinkedInFollowerSearch: z.boolean().nullish().catch(null),
    username: NameSchema,
  })
  .transform((account): AdaptlyPostAccount => {
    const { displayName, id, platform, status, username } = account;
    const handle = username && platform !== PLATFORMS.linkedin ? `@${username}` : null;

    return {
      id,
      isCompanyPage: account.supportsLinkedInFollowerSearch ?? null,
      name: handle?.replace(/^@+/, "@") ?? displayName ?? username,
      platform,
      status: status === "active" ? ContentAccountStatus.active : ContentAccountStatus.signed_out,
    };
  });

const AccountsSchema = z.object({ accounts: z.array(AccountSchema) });

const LoginLinkSchema = z.object({
  startUrls: z.array(z.object({ platform: z.string(), url: z.url() })),
  token: z.string().min(1),
});

const DraftSchema = z.object({ postId: z.string().min(1) });

const PublishedSchema = z.object({ awaitingApproval: z.boolean().default(false) });

const PostSchema = z.object({
  platforms: z.array(
    z.object({
      errorMessage: DetailSchema,
      platform: z.string(),
      postUrl: z
        .string()
        .nullish()
        .catch(null)
        .transform((url) => parseWebUrl(url ?? "")?.href ?? null),
      publishedAt: z.iso.datetime({ offset: true }).nullish().catch(null),
      status: z.string(),
    }),
  ),
  status: z.string(),
});

interface PostTexts {
  platforms: ReadonlyArray<{ text?: string | null }>;
  text?: string | null;
}

function textsOf({ platforms, text: shared }: PostTexts): string[] {
  return [shared, ...platforms.map(({ text }) => text)].flatMap((text) => text || []);
}

function isBlank(value: unknown): boolean {
  return Array.isArray(value) ? value.every(isBlank) : !value;
}

function hasOtherFields(fields: object, known: ReadonlySet<string>): boolean {
  return Object.entries(fields).some(([name, value]) => !known.has(name) && !isBlank(value));
}

const DateTimeSchema = z.iso.datetime({ offset: true }).transform((moment) => new Date(moment));

const POST_FIELDS: ReadonlySet<string> = new Set([
  "contentType",
  "createdAt",
  "id",
  "mediaRetained",
  "platforms",
  "status",
  "text",
  "timezone",
  "updatedAt",
  "userId",
]);

const ENTRY_FIELDS: ReadonlySet<string> = new Set([
  "accountName",
  "connectionId",
  "createdAt",
  "id",
  "linkedinLink",
  "pageId",
  "platform",
  "redditTarget",
  "status",
  "text",
  "updatedAt",
  "wordpressStatus",
]);

const StoredPostSchema = z
  .looseObject({
    createdAt: DateTimeSchema,
    id: z.string().min(1),
    platforms: z.array(
      z.looseObject({
        linkedinLink: z.string().nullish(),
        text: z.string().nullish(),
        updatedAt: DateTimeSchema,
      }),
    ),
    status: z.string(),
    text: z.string().nullish(),
    updatedAt: DateTimeSchema,
  })
  .transform((post): StoredAdaptlyPost => {
    const { createdAt, id, platforms, status } = post;
    const [entry] = platforms;
    const changedAt = Math.max(...[post, ...platforms].map(({ updatedAt }) => Number(updatedAt)));

    return {
      changedAfterMs: changedAt - createdAt.getTime(),
      createdAt,
      hasMore:
        platforms.length !== 1 ||
        hasOtherFields(post, POST_FIELDS) ||
        platforms.some((one) => hasOtherFields(one, ENTRY_FIELDS)),
      id,
      isDraft: status === "DRAFT",
      link: entry?.linkedinLink || null,
      texts: textsOf(post),
    };
  });

const TextSchema = z.object({ text: z.string().nullish() });

const WrittenTextsSchema = TextSchema.extend({ platforms: z.array(TextSchema) }).transform(textsOf);

const StoredPostsSchema = z.object({ hasMore: z.boolean(), posts: z.array(StoredPostSchema) });

interface AdaptlyPostRequest {
  body?: unknown;
  method: "DELETE" | "GET" | "PATCH" | "POST";
  operation: string;
  path: string;
}

interface AdaptlyPostErrorDetails {
  cause?: unknown;
  detail?: string | null;
  retryAfterSeconds?: number | null;
  status?: number;
}

export interface AdaptlyPostAccount extends ContentAccountFacts {
  id: string;
  platform: string;
}

export interface LoginLinkRequest {
  name: string;
  network: ContentNetwork;
  returnUrl: string;
}

export interface LoginLink {
  token: string;
  url: string;
}

export interface AdaptlyPostDraft {
  accountId: string;
  link: string | null;
  text: string;
}

export interface StoredAdaptlyPost {
  changedAfterMs: number;
  createdAt: Date;
  hasMore: boolean;
  id: string;
  isDraft: boolean;
  link: string | null;
  texts: string[];
}

export type AdaptlyPostProgress =
  | { detail: string | null; state: "failed" }
  | { postedAt: Date; postUrl: string | null; state: "published" }
  | { state: "draft" | "waiting" };

export class AdaptlyPostError extends Error {
  readonly #detail: string | null;

  public readonly retryAfterSeconds: number | null;
  public readonly status: number | null;

  public constructor(message: string, details: AdaptlyPostErrorDetails = {}) {
    super(message, { cause: details.cause });
    this.name = "AdaptlyPostError";
    this.#detail = details.detail ?? null;
    this.retryAfterSeconds = details.retryAfterSeconds ?? null;
    this.status = details.status ?? null;
  }

  public get detail(): string | null {
    return this.#detail;
  }
}

export function isAdaptlyPostSetUp(): boolean {
  return env.ADAPTLYPOST_API_KEY !== undefined && env.ADAPTLYPOST_WEBHOOK_SECRET !== undefined;
}

export function isOnNetwork(
  { platform }: Pick<AdaptlyPostAccount, "platform">,
  network: ContentNetwork,
): boolean {
  return platform === PLATFORMS[network];
}

function requestHeaders({ body, operation }: AdaptlyPostRequest): Headers {
  const apiKey = env.ADAPTLYPOST_API_KEY;

  if (apiKey === undefined || !fitsInHeader(apiKey)) {
    throw new AdaptlyPostError(`AdaptlyPost ${operation} needs an API key that fits in a header`);
  }

  const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${apiKey}` });

  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  return headers;
}

function refusal(operation: string, { headers, status }: Response, text: string): AdaptlyPostError {
  const { code, detail } = ErrorSchema.parse(JsonTextSchema.safeParse(text).data);
  const named = [`HTTP ${String(status)}`, code].filter(Boolean).join(", ");

  return new AdaptlyPostError(`AdaptlyPost ${operation} answered ${named}`, {
    detail,
    retryAfterSeconds: numericHeader(headers, "Retry-After"),
    status,
  });
}

async function askAdaptlyPost(request: AdaptlyPostRequest): Promise<string> {
  const { body, method, operation, path } = request;
  const headers = requestHeaders(request);
  let response: Response;
  let text: string;

  try {
    response = await fetch(`${env.ADAPTLYPOST_BASE_URL ?? BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeoutSignal(TIMEOUT_MS),
    });
    text = await response.text();
  } catch (err) {
    throw new AdaptlyPostError(`AdaptlyPost ${operation} could not be reached`, { cause: err });
  }

  if (!response.ok) {
    throw refusal(operation, response, text);
  }

  return text;
}

async function readAdaptlyPost<T>(request: AdaptlyPostRequest, schema: z.ZodType<T>): Promise<T> {
  const answer = JsonTextSchema.pipe(schema).safeParse(await askAdaptlyPost(request));

  if (!answer.success) {
    throw new AdaptlyPostError(
      `AdaptlyPost ${request.operation} gave an answer that can't be read`,
    );
  }

  return answer.data;
}

async function unlessMissing<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask();
  } catch (err) {
    if (err instanceof AdaptlyPostError && err.status === httpStatus.NOT_FOUND) {
      return null;
    }

    throw err;
  }
}

async function removeAtAdaptlyPost(operation: string, path: string): Promise<void> {
  await unlessMissing(async () => askAdaptlyPost({ operation, method: "DELETE", path }));
}

function isLoginPage(url: string): boolean {
  const { origin } = new URL(url);
  const testUrl = env.ADAPTLYPOST_BASE_URL;

  return origin === LOGIN_ORIGIN || (testUrl !== undefined && origin === new URL(testUrl).origin);
}

export async function listAccounts(): Promise<AdaptlyPostAccount[]> {
  const { accounts } = await readAdaptlyPost(
    { operation: "accounts", method: "GET", path: "/social-accounts" },
    AccountsSchema,
  );

  return accounts;
}

export async function createLoginLink({
  name,
  network,
  returnUrl,
}: LoginLinkRequest): Promise<LoginLink> {
  const { startUrls, token } = await readAdaptlyPost(
    {
      operation: "login_link",
      method: "POST",
      path: "/connect-links",
      body: {
        allowedPlatforms: [PLATFORMS[network]],
        expiresAt: new Date(Date.now() + LINK_LIFETIME_MS).toISOString(),
        maxAccounts: 1,
        name,
        returnUrl,
        visibility: "PRIVATE",
      },
    },
    LoginLinkSchema,
  );
  const start = startUrls.find((startUrl) => isOnNetwork(startUrl, network));

  if (start === undefined || !isLoginPage(start.url)) {
    throw new AdaptlyPostError("AdaptlyPost login_link didn't lead to its own login page");
  }

  return { token, url: start.url };
}

export async function revokeLoginLink(token: string): Promise<void> {
  await removeAtAdaptlyPost("login_link_revoke", `/connect-links/${encodeURIComponent(token)}`);
}

export async function deleteAccount(accountId: string): Promise<void> {
  await removeAtAdaptlyPost("account_delete", `/social-accounts/${encodeURIComponent(accountId)}`);
}

function postPath(postId: string): string {
  return `/social-posts/${encodeURIComponent(postId)}`;
}

export async function createDraft({ accountId, link, text }: AdaptlyPostDraft): Promise<string> {
  const { postId } = await readAdaptlyPost(
    {
      operation: "post_create",
      method: "POST",
      path: "/social-posts",
      body: {
        accountIds: [accountId],
        contentType: "TEXT",
        linkedinConfigs: link === null ? undefined : [{ connectionId: accountId, link }],
        saveAsDraft: true,
        text,
        timezone: "UTC",
      },
    },
    DraftSchema,
  );

  return postId;
}

export async function writeDraft(postId: string, text: string): Promise<string[]> {
  const answer = await askAdaptlyPost({
    operation: "post_write",
    method: "PATCH",
    path: postPath(postId),
    body: { text },
  });

  return JsonTextSchema.pipe(WrittenTextsSchema).catch([]).parse(answer);
}

export async function readStoredPost(postId: string): Promise<StoredAdaptlyPost | null> {
  return unlessMissing(() =>
    readAdaptlyPost(
      { operation: "post_read", method: "GET", path: postPath(postId) },
      StoredPostSchema,
    ),
  );
}

export async function listNewestDrafts(
  offset: number,
): Promise<{ hasMore: boolean; posts: StoredAdaptlyPost[] }> {
  const query = new URLSearchParams({
    limit: String(DRAFTS_PER_PAGE),
    offset: String(offset),
    sortOrder: "NEWEST",
    statuses: "DRAFT",
  });

  return readAdaptlyPost(
    { operation: "post_list", method: "GET", path: `/social-posts?${query.toString()}` },
    StoredPostsSchema,
  );
}

export async function publishDraft(postId: string): Promise<{ awaitingApproval: boolean }> {
  return readAdaptlyPost(
    {
      operation: "post_publish",
      method: "POST",
      path: `${postPath(postId)}/publish`,
      body: { publishNow: true, timezone: "UTC" },
    },
    PublishedSchema,
  );
}

export async function readPost(
  postId: string,
  network: ContentNetwork,
): Promise<AdaptlyPostProgress | null> {
  const post = await unlessMissing(() =>
    readAdaptlyPost({ operation: "post_read", method: "GET", path: postPath(postId) }, PostSchema),
  );
  const entry = post?.platforms.find((platform) => isOnNetwork(platform, network));

  if (post === null) {
    return null;
  }

  if (entry?.status === "PUBLISHED") {
    const { postUrl, publishedAt } = entry;
    return {
      postedAt: publishedAt ? new Date(publishedAt) : new Date(),
      postUrl,
      state: "published",
    };
  }

  if (post.status === "DRAFT") {
    return { state: "draft" };
  }

  return entry?.status === "FAILED"
    ? { detail: entry.errorMessage, state: "failed" }
    : { state: "waiting" };
}

export async function deletePost(postId: string): Promise<"deleted" | "publishing"> {
  try {
    await removeAtAdaptlyPost("post_delete", postPath(postId));
    return "deleted";
  } catch (err) {
    if (err instanceof AdaptlyPostError && err.status === httpStatus.CONFLICT) {
      return "publishing";
    }

    throw err;
  }
}
