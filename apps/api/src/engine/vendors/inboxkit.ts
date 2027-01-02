import { timeoutSignal } from "@huglead/async-utils";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../../env.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { fitsInHeader } from "./vendor-request.js";

const BASE_URL = "https://api.inboxkit.com/v1/api";
const TIMEOUT_MS = time.TEN_SECONDS;
const ORDER_TIMEOUT_MS = time.THIRTY_SECONDS;
const MAX_PRICE_DOLLARS = 20;
const MAX_OFFERS = 10;
const MAX_LISTED = 100;
const ENDING = ".com";

const RegistrantFieldSchema = z.string().trim().min(1);

const RegistrantSchema = z.object({
  first_name: RegistrantFieldSchema,
  last_name: RegistrantFieldSchema,
  email: z.email(),
  phone: RegistrantFieldSchema,
  address_line1: RegistrantFieldSchema,
  city: RegistrantFieldSchema,
  state: RegistrantFieldSchema,
  country: RegistrantFieldSchema,
  postal_code: RegistrantFieldSchema,
});

type Registrant = z.infer<typeof RegistrantSchema>;

const OffersSchema = z.object({ domains: z.array(z.looseObject({ name: z.string() })) });

const BuyableSchema = z.object({
  available: z.literal(true),
  banned: z.literal(false),
  google_workspace_available: z.literal(true),
  is_premium: z.literal(false),
  price: z.number().nonnegative().max(MAX_PRICE_DOLLARS),
});

const PaidOrderSchema = z.object({
  domain_uids: z.array(z.string().min(1)).length(1),
  payment_type: z.literal("wallet"),
});

export type InboxkitDomainState = "active" | "lost" | "registering" | "unknown" | "unpaid";

const DOMAIN_STATES: ReadonlyMap<string, InboxkitDomainState> = new Map([
  ["active", "active"],
  ["cancelled", "lost"],
  ["cart", "unpaid"],
  ["deleted", "lost"],
  ["dns_setup_pending", "registering"],
  ["inactive", "registering"],
  ["no_longer_available", "lost"],
  ["payment_failed", "lost"],
  ["payment_processing", "registering"],
  ["pending_payment", "unpaid"],
  ["refunded", "lost"],
  ["refunded_due_to_banned_keywords", "lost"],
  ["registration_in_progress", "registering"],
  ["waiting_for_dns_propagation", "registering"],
]);

const DomainSchema = z
  .object({ name: z.string(), status: z.string(), uid: z.string().min(1) })
  .transform(({ name, status, uid }): InboxkitDomain => ({
    id: uid,
    name: name.toLowerCase(),
    state: DOMAIN_STATES.get(status) ?? "unknown",
  }));

const DomainListSchema = z.object({ domains: z.array(DomainSchema) });

interface InboxkitRequest {
  body: unknown;
  operation: string;
  path: string;
  timeoutMs?: number;
}

interface InboxkitErrorDetails {
  cause?: unknown;
  status?: number;
}

export interface InboxkitDomain {
  id: string;
  name: string;
  state: InboxkitDomainState;
}

export interface DomainOrder {
  forwardingUrl: string;
  name: string;
}

export class InboxkitError extends Error {
  public readonly status: number | null;

  public constructor(message: string, { cause, status }: InboxkitErrorDetails = {}) {
    super(message, { cause });
    this.name = "InboxkitError";
    this.status = status ?? null;
  }
}

function registrantOrNull(): Registrant | null {
  return JsonTextSchema.pipe(RegistrantSchema).safeParse(env.DOMAIN_REGISTRANT).data ?? null;
}

export function isInboxkitSetUp(): boolean {
  return (
    env.INBOXKIT_API_KEY !== undefined &&
    env.INBOXKIT_WORKSPACE_ID !== undefined &&
    env.INBOXKIT_EVENTS_SECRET !== undefined &&
    registrantOrNull() !== null
  );
}

function requestHeaders(operation: string): Headers {
  const { INBOXKIT_API_KEY: apiKey, INBOXKIT_WORKSPACE_ID: workspaceId } = env;

  if (
    apiKey === undefined ||
    workspaceId === undefined ||
    ![apiKey, workspaceId].every(fitsInHeader)
  ) {
    throw new InboxkitError(
      `InboxKit ${operation} needs an API key and a workspace id that fit in a header`,
    );
  }

  return new Headers({
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "X-Workspace-Id": workspaceId,
  });
}

async function readInboxkit<T>(
  { body, operation, path, timeoutMs = TIMEOUT_MS }: InboxkitRequest,
  schema: z.ZodType<T>,
): Promise<T> {
  const headers = requestHeaders(operation);
  let response: Response;
  let text: string;

  try {
    response = await fetch(`${env.INBOXKIT_BASE_URL ?? BASE_URL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: timeoutSignal(timeoutMs),
    });
    text = await response.text();
  } catch (err) {
    throw new InboxkitError(`InboxKit ${operation} could not be reached`, { cause: err });
  }

  const { ok, status } = response;

  if (!ok) {
    throw new InboxkitError(`InboxKit ${operation} answered HTTP ${String(status)}`, { status });
  }

  const answer = JsonTextSchema.pipe(schema).safeParse(text);

  if (!answer.success) {
    throw new InboxkitError(`InboxKit ${operation} gave an answer that can't be read`);
  }

  return answer.data;
}

export async function canBuyDomain(name: string): Promise<boolean> {
  const { domains } = await readInboxkit(
    {
      operation: "domain_search",
      path: "/domains/search",
      body: {
        page: 1,
        num: MAX_OFFERS,
        keyword: name.slice(0, -ENDING.length),
        show_unavailable: true,
        check_banned: true,
        check_google_workspace_availability: true,
        check_ms365_workspace_availability: false,
        registration_years: 1,
        tlds: [ENDING],
      },
    },
    OffersSchema,
  );
  const offer = domains.find((domain) => domain.name.toLowerCase() === name);

  return BuyableSchema.safeParse(offer).success;
}

export async function registerDomain({ forwardingUrl, name }: DomainOrder): Promise<string> {
  const { domain_uids: ids } = await readInboxkit(
    {
      operation: "domain_order",
      path: "/domains/register",
      timeoutMs: ORDER_TIMEOUT_MS,
      body: {
        contact_details: registrantOrNull(),
        domain_forwarding_url: forwardingUrl,
        domains: [{ name, registration_years: 1 }],
        use_wallet_balance: true,
      },
    },
    PaidOrderSchema,
  );

  return ids.join();
}

export async function listDomains(
  filter: { id: string } | { name: string },
): Promise<InboxkitDomain[]> {
  const { domains } = await readInboxkit(
    {
      operation: "domain_list",
      path: "/domains/list",
      body: {
        page: 1,
        limit: MAX_LISTED,
        ...("id" in filter ? { uids: [filter.id] } : { keywords: filter.name }),
      },
    },
    DomainListSchema,
  );

  return domains.filter((domain) =>
    "id" in filter ? domain.id === filter.id : domain.name === filter.name,
  );
}
