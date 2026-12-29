import { LeadRelation } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { accountPath, UNCACHED } from "./unipile-list.js";
import { askUnipile, callUnipile, isGoneAtProvider, UnipileError } from "./unipile.js";

const REQUEST_TIMEOUT_MS = time.THIRTY_SECONDS;
const REQUESTS_PER_PAGE = 50;
const MAX_PAGES = 10;

const ALREADY_ASKED = /already been sent/i;
const ASKED_RECENTLY = /past 3 weeks/i;
const CONFLICT = "provider/conflict";
const LIMIT_REACHED = "provider/usage_limit_reached";
const UNPROCESSABLE = "provider/unprocessable_entity";

const CONNECTED = "FIRST_DEGREE";
const WAITING = "PENDING";
const RECEIVED = "received";
const STRANGERS: ReadonlySet<string> = new Set(["SECOND_DEGREE", "THIRD_DEGREE"]);

const REQUESTS_PATH = "/users/me/relation-requests";

const PersonIdSchema = z.string().trim().min(1).max(1000);

const ProfileSchema = z.object({
  id: PersonIdSchema,
  specifics: z.object({
    network_distance: z.string().nullish(),
    relation_request: z.object({ type: z.string() }).nullish(),
    relation_request_status: z.string().nullish(),
  }),
});

const SentRequestsSchema = z.object({
  data: z.array(z.object({ user: z.object({ id: z.string() }) })),
  next_cursor: z.string().nullish(),
  total_count: z.number().nullish(),
});

export type RequestRefusal = "already_asked" | "asked_recently" | "limit_reached";

export interface LinkedinPerson {
  personId: string | null;
  relation: LeadRelation;
}

function relationIn({
  network_distance: distance,
  relation_request: request,
  relation_request_status: status,
}: z.infer<typeof ProfileSchema>["specifics"]): LeadRelation {
  if (distance === CONNECTED) {
    return LeadRelation.connected;
  }

  if (status === WAITING || (!status && request)) {
    return request?.type === RECEIVED ? LeadRelation.asked : LeadRelation.requested;
  }

  return STRANGERS.has(distance ?? "") ? LeadRelation.stranger : LeadRelation.unreachable;
}

export async function readPerson(accountId: string, member: string): Promise<LinkedinPerson> {
  try {
    const { id, specifics } = await callUnipile(
      {
        headers: UNCACHED,
        method: "GET",
        operation: "linkedin_profile",
        path: accountPath(
          accountId,
          `/users/${encodeURIComponent(member)}?variant=linkedin_classic`,
        ),
      },
      ProfileSchema,
    );

    return { personId: id, relation: relationIn(specifics) };
  } catch (err) {
    if (isGoneAtProvider(err)) {
      return { personId: null, relation: LeadRelation.unreachable };
    }

    throw err;
  }
}

export async function askToConnect(accountId: string, personId: string): Promise<void> {
  const operation = "relation_request";
  const { status } = await askUnipile({
    body: { user_id: personId },
    method: "POST",
    operation,
    path: accountPath(accountId, REQUESTS_PATH),
    timeoutMs: REQUEST_TIMEOUT_MS,
  });

  if (status !== httpStatus.CREATED) {
    throw new UnipileError(`Unipile ${operation} didn't say that the request was sent`, { status });
  }
}

export function requestRefusalOf(err: unknown): RequestRefusal | null {
  if (!(err instanceof UnipileError)) {
    return null;
  }

  if (err.type === LIMIT_REACHED) {
    return "limit_reached";
  }

  if (err.type === CONFLICT && err.says(ALREADY_ASKED)) {
    return "already_asked";
  }

  return err.type === UNPROCESSABLE && err.says(ASKED_RECENTLY) ? "asked_recently" : null;
}

export async function hasRequestWaiting(accountId: string, personId: string): Promise<boolean> {
  const operation = "relation_requests";
  let cursor: string | null = null;
  let seen = 0;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      type: "sent",
      limit: String(REQUESTS_PER_PAGE),
      ...(cursor === null ? { offset: String(seen) } : { cursor }),
    });
    const answer: z.infer<typeof SentRequestsSchema> = await callUnipile(
      {
        headers: UNCACHED,
        method: "GET",
        operation,
        path: accountPath(accountId, `${REQUESTS_PATH}?${params.toString()}`),
      },
      SentRequestsSchema,
    );

    if (answer.data.some(({ user }) => user.id === personId)) {
      return true;
    }

    seen += answer.data.length;
    const isEnd = !answer.next_cursor && (cursor !== null || answer.data.length === 0);

    if (isEnd && seen >= (answer.total_count ?? 0)) {
      return false;
    }

    if (isEnd) {
      break;
    }

    cursor = answer.next_cursor ?? null;
  }

  throw new Error(`Unipile ${operation} is too short to say that someone wasn't asked`);
}
