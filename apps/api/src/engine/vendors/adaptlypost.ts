import { timeoutSignal } from "@huglead/async-utils";
import { type ContentAccountFacts, ContentAccountStatus, ContentNetwork } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../../env.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { fitsInHeader } from "./vendor-request.js";

const BASE_URL = "https://post.adaptlypost.com/post/api/v1";
const LOGIN_ORIGIN = "https://auth.adaptlypost.com";
const TIMEOUT_MS = time.TEN_SECONDS;
const LINK_LIFETIME_MS = time.ONE_HOUR + time.FIVE_MINUTES;

const PLATFORMS = {
  [ContentNetwork.linkedin]: "LINKEDIN",
  [ContentNetwork.x]: "TWITTER",
  [ContentNetwork.instagram]: "INSTAGRAM",
} as const satisfies Record<ContentNetwork, string>;

const ErrorSchema = z
  .object({ code: z.string().max(100).nullable().catch(null) })
  .catch({ code: null });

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
    username: NameSchema,
  })
  .transform(({ displayName, id, platform, status, username }): AdaptlyPostAccount => {
    const handle = username && platform !== PLATFORMS.linkedin ? `@${username}` : null;

    return {
      id,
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

interface AdaptlyPostRequest {
  body?: unknown;
  method: "DELETE" | "GET" | "POST";
  operation: string;
  path: string;
}

interface AdaptlyPostErrorDetails {
  cause?: unknown;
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

export class AdaptlyPostError extends Error {
  public readonly status: number | null;

  public constructor(message: string, { cause, status }: AdaptlyPostErrorDetails = {}) {
    super(message, { cause });
    this.name = "AdaptlyPostError";
    this.status = status ?? null;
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

function refusal(operation: string, status: number, text: string): AdaptlyPostError {
  const { code } = ErrorSchema.parse(JsonTextSchema.safeParse(text).data);
  const named = [`HTTP ${String(status)}`, code].filter(Boolean).join(", ");

  return new AdaptlyPostError(`AdaptlyPost ${operation} answered ${named}`, { status });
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
    throw refusal(operation, response.status, text);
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

async function removeAtAdaptlyPost(operation: string, path: string): Promise<void> {
  try {
    await askAdaptlyPost({ operation, method: "DELETE", path });
  } catch (err) {
    if (!(err instanceof AdaptlyPostError) || err.status !== httpStatus.NOT_FOUND) {
      throw err;
    }
  }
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
