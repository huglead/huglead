import { timeoutSignal } from "@huglead/async-utils";
import { SendingAccountKind, SendingAccountStatus, type SendingAccountFacts } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { SendingAccountStatusSchema } from "@huglead/storage-values";
import * as z from "zod";
import { env } from "../../env.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { fitsInHeader } from "./vendor-request.js";

const BASE_URL = "https://api.unipile.com/v2";
const TIMEOUT_MS = time.TEN_SECONDS;
const LINK_LIFETIME_MS = time.TEN_MINUTES;
const ACCOUNT_GONE = "api/resource_not_found";

const PROVIDERS = {
  [SendingAccountKind.linkedin]: "linkedin",
  [SendingAccountKind.email]: ["google", "outlook", "imap"],
} as const;

const LOGIN_CONFIG = {
  [SendingAccountKind.linkedin]: {
    linkedin: {
      allow_methods: ["credentials"],
      allow_product_selection: false,
      products: ["classic"],
    },
  },
  [SendingAccountKind.email]: undefined,
} as const;

const ErrorSchema = z
  .object({
    type: z.string().max(100).nullable().catch(null),
    req_id: z.union([z.string(), z.number()]).optional().catch(undefined),
    "req-id": z.union([z.string(), z.number()]).optional().catch(undefined),
  })
  .catch({ type: null });

const AuthLinkSchema = z.object({ link: z.url({ protocol: /^https?$/ }) });

const AccountSchema = z
  .object({
    is_locked: z.boolean(),
    name: z.string().trim().nullish(),
    provider: z.string(),
    status: SendingAccountStatusSchema.exclude(["locked"]).catch(SendingAccountStatus.errored),
    user_id: z.string().nullish(),
  })
  .transform(
    ({ is_locked: isLocked, name, provider, status, user_id: userId }): SendingAccountFacts => ({
      name: name || null,
      provider,
      providerUserId: userId ?? null,
      status: isLocked ? SendingAccountStatus.locked : status,
    }),
  );

interface UnipileRequest {
  body?: unknown;
  headers?: Readonly<Record<string, string>>;
  method: "GET" | "POST";
  operation: string;
  path: string;
}

interface UnipileErrorDetails {
  cause?: unknown;
  status?: number;
  type?: string | null;
}

export interface AuthLinkRequest {
  accountId?: string;
  kind: SendingAccountKind;
  redirectUrl: string;
  state: string;
}

export class UnipileError extends Error {
  public readonly status: number | null;

  public readonly type: string | null;

  public constructor(message: string, { cause, status, type }: UnipileErrorDetails = {}) {
    super(message, { cause });
    this.name = "UnipileError";
    this.status = status ?? null;
    this.type = type ?? null;
  }
}

export function isAccountGone(err: unknown): boolean {
  return err instanceof UnipileError && err.type === ACCOUNT_GONE;
}

export function isUnipileSetUp(): boolean {
  return env.UNIPILE_API_KEY !== undefined && env.UNIPILE_WEBHOOK_SECRET !== undefined;
}

function requestHeaders({ body, headers, operation }: UnipileRequest): Headers {
  const apiKey = env.UNIPILE_API_KEY;

  if (apiKey === undefined || !fitsInHeader(apiKey)) {
    throw new UnipileError(`Unipile ${operation} needs an API key that fits in a header`);
  }

  const sent = new Headers(headers);
  sent.set("Accept", "application/json");
  sent.set("X-API-KEY", apiKey);

  if (body !== undefined) {
    sent.set("Content-Type", "application/json");
  }

  return sent;
}

function refusal(operation: string, status: number, text: string): UnipileError {
  const parsed = JsonTextSchema.safeParse(text);
  const { type, req_id: id, "req-id": otherId } = ErrorSchema.parse(parsed.data);
  const requestId = id ?? otherId;
  const named = [`HTTP ${String(status)}`, type, requestId && `request ${String(requestId)}`];

  return new UnipileError(`Unipile ${operation} answered ${named.filter(Boolean).join(", ")}`, {
    status,
    type,
  });
}

async function send(
  request: UnipileRequest,
): Promise<{ ok: boolean; status: number; text: string }> {
  const { body, method, operation, path } = request;
  const headers = requestHeaders(request);

  try {
    const response = await fetch(`${env.UNIPILE_BASE_URL ?? BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeoutSignal(TIMEOUT_MS),
    });

    return { ok: response.ok, status: response.status, text: await response.text() };
  } catch (err) {
    throw new UnipileError(`Unipile ${operation} could not be reached`, { cause: err });
  }
}

async function callUnipile<T>(request: UnipileRequest, schema: z.ZodType<T>): Promise<T> {
  const { ok, status, text } = await send(request);

  if (!ok) {
    throw refusal(request.operation, status, text);
  }

  const answer = JsonTextSchema.pipe(schema).safeParse(text);

  if (!answer.success) {
    throw new UnipileError(`Unipile ${request.operation} gave an answer that can't be read`, {
      status,
    });
  }

  return answer.data;
}

export async function createAuthLink({
  accountId,
  kind,
  redirectUrl,
  state,
}: AuthLinkRequest): Promise<string> {
  const { link } = await callUnipile(
    {
      operation: "auth_link",
      method: "POST",
      path: "/auth/link",
      body: {
        ...(accountId === undefined ? { providers: PROVIDERS[kind] } : { account_id: accountId }),
        config: LOGIN_CONFIG[kind],
        expires_on: new Date(Date.now() + LINK_LIFETIME_MS).toISOString(),
        redirect_uri: redirectUrl,
        state,
      },
    },
    AuthLinkSchema,
  );

  return link;
}

export async function readAccount(accountId: string): Promise<SendingAccountFacts> {
  return callUnipile(
    {
      operation: "account",
      method: "GET",
      path: `/accounts/${encodeURIComponent(accountId)}`,
      headers: { "Cache-Control": "no-cache" },
    },
    AccountSchema,
  );
}
