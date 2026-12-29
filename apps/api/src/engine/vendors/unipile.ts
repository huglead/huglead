import { timeoutSignal } from "@huglead/async-utils";
import { SendingAccountKind, SendingAccountStatus, type SendingAccountFacts } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { SendingAccountStatusSchema } from "@huglead/storage-values";
import * as z from "zod";
import { env } from "../../env.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { fitsInHeader } from "./vendor-request.js";

const BASE_URL = "https://api.unipile.com/v2";
const TIMEOUT_MS = time.TEN_SECONDS;
const LINK_LIFETIME_MS = time.TEN_MINUTES;
const ACCOUNT_GONE = "api/resource_not_found";
const GONE_AT_PROVIDER = "provider/resource_not_found";
const PARAMETER_REFUSED = /^(?:api|provider)\/invalid_parameters$/;
const CONVERSATIONS_PER_PAGE = 1000;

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
    detail: z.string().max(1000).optional().catch(undefined),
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

const AccountDeletedSchema = z.object({ success: z.literal(true) });

const WebhookEndpointsSchema = z.object({
  data: z.array(z.object({ enabled: z.boolean(), id: z.string().min(1), url: z.string() })),
});

const ConversationsSchema = z.object({
  data: z.array(z.object({ event_id: z.string().min(1) })),
});

interface UnipileRequest {
  body?: unknown;
  headers?: Readonly<Record<string, string>>;
  method: "DELETE" | "GET" | "POST";
  operation: string;
  path: string;
  timeoutMs?: number;
}

interface UnipileErrorDetails {
  cause?: unknown;
  detail?: string;
  status?: number;
  type?: string | null;
}

interface UnipileAnswer {
  status: number;
  text: string;
}

export interface EventToReplay {
  endpointId: string;
  eventId: string;
}

export interface AuthLinkRequest {
  accountId?: string;
  kind: SendingAccountKind;
  redirectUrl: string;
  state: string;
}

export class UnipileError extends Error {
  readonly #detail: string;

  public readonly status: number | null;

  public readonly type: string | null;

  public constructor(
    message: string,
    { cause, detail = "", status, type }: UnipileErrorDetails = {},
  ) {
    super(message, { cause });
    this.#detail = detail;
    this.name = "UnipileError";
    this.status = status ?? null;
    this.type = type ?? null;
  }

  public says(words: RegExp): boolean {
    return words.test(this.#detail);
  }
}

export function isAccountGone(err: unknown): boolean {
  return err instanceof UnipileError && err.type === ACCOUNT_GONE;
}

export function isGoneAtProvider(err: unknown): boolean {
  return (
    err instanceof UnipileError &&
    err.status === httpStatus.NOT_FOUND &&
    err.type === GONE_AT_PROVIDER
  );
}

export function isParameterRefused(err: unknown): boolean {
  return (
    err instanceof UnipileError &&
    err.status === httpStatus.BAD_REQUEST &&
    PARAMETER_REFUSED.test(err.type ?? "")
  );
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
  const { detail, type, req_id: id, "req-id": otherId } = ErrorSchema.parse(parsed.data);
  const requestId = id ?? otherId;
  const named = [`HTTP ${String(status)}`, type, requestId && `request ${String(requestId)}`];

  return new UnipileError(`Unipile ${operation} answered ${named.filter(Boolean).join(", ")}`, {
    detail,
    status,
    type,
  });
}

async function send(request: UnipileRequest): Promise<UnipileAnswer & { ok: boolean }> {
  const { body, method, operation, path, timeoutMs = TIMEOUT_MS } = request;
  const headers = requestHeaders(request);

  try {
    const response = await fetch(`${env.UNIPILE_BASE_URL ?? BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeoutSignal(timeoutMs),
    });

    return { ok: response.ok, status: response.status, text: await response.text() };
  } catch (err) {
    throw new UnipileError(`Unipile ${operation} could not be reached`, { cause: err });
  }
}

export async function askUnipile(request: UnipileRequest): Promise<UnipileAnswer> {
  const { ok, status, text } = await send(request);

  if (!ok) {
    throw refusal(request.operation, status, text);
  }

  return { status, text };
}

export async function callUnipile<T>(request: UnipileRequest, schema: z.ZodType<T>): Promise<T> {
  const { status, text } = await askUnipile(request);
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

export async function deleteAccount(accountId: string): Promise<void> {
  try {
    await callUnipile(
      {
        operation: "account_delete",
        method: "DELETE",
        path: `/accounts/${encodeURIComponent(accountId)}`,
      },
      AccountDeletedSchema,
    );
  } catch (err) {
    if (!isAccountGone(err)) {
      throw err;
    }
  }
}

export async function findWebhookEndpoint(url: string): Promise<string | null> {
  const { data } = await callUnipile(
    { operation: "webhook_endpoints", method: "GET", path: "/webhooks/endpoints/" },
    WebhookEndpointsSchema,
  );
  const endpoint = data.find(
    ({ enabled, url: listedUrl }) => enabled && URL.parse(listedUrl)?.href === url,
  );

  return endpoint?.id ?? null;
}

export async function listFailedEvents(endpointId: string, since: Date): Promise<string[]> {
  const query = new URLSearchParams({
    created_after: since.toISOString(),
    endpoint_id: endpointId,
    limit: String(CONVERSATIONS_PER_PAGE),
    status: "failed",
  });
  const { data } = await callUnipile(
    {
      operation: "webhook_conversations",
      method: "GET",
      path: `/webhooks/conversations/?${query.toString()}`,
      headers: { "Cache-Control": "no-cache" },
    },
    ConversationsSchema,
  );

  return [...new Set(data.map(({ event_id: eventId }) => eventId))];
}

export async function replayEvent({ endpointId, eventId }: EventToReplay): Promise<void> {
  const query = new URLSearchParams({ endpoint_id: endpointId });

  await askUnipile({
    operation: "webhook_replay",
    method: "POST",
    path: `/webhooks/events/${encodeURIComponent(eventId)}/replay?${query.toString()}`,
  });
}
