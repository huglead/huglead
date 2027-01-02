import { LeadRelation } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { accountPath, UNCACHED } from "./unipile-list.js";
import { askUnipile, callUnipile, isGoneAtProvider, UnipileError } from "./unipile.js";

const REQUEST_TIMEOUT_MS = time.THIRTY_SECONDS;
const REQUESTS_PER_PAGE = 50;
const MAX_PAGES = 10;

const ABOUT_THE_NOTE = /custom messages?/i;
const ALREADY_ASKED = /already been sent/i;
const ALREADY_FOLLOWED = /already follow/i;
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
    notify_visit_token: z.string().nullish(),
    relation_request: z.object({ type: z.string() }).nullish(),
    relation_request_status: z.string().nullish(),
  }),
});

const SentRequestsSchema = z.object({
  data: z.array(z.object({ id: z.string(), user: z.object({ id: z.string() }) })),
  next_cursor: z.string().nullish(),
  total_count: z.number().nullish(),
});

export type RequestRefusal = "already_asked" | "asked_recently" | "limit_reached" | "note_refused";

export interface LinkedinPerson {
  personId: string | null;
  relation: LeadRelation;
  visitToken: string | null;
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

    return {
      personId: id,
      relation: relationIn(specifics),
      visitToken: specifics.notify_visit_token ?? null,
    };
  } catch (err) {
    if (isGoneAtProvider(err)) {
      return { personId: null, relation: LeadRelation.unreachable, visitToken: null };
    }

    throw err;
  }
}

export async function askToConnect(
  accountId: string,
  personId: string,
  note: string,
): Promise<void> {
  const operation = "relation_request";
  const { status } = await askUnipile({
    body: { user_id: personId, ...(note !== "" && { message: note }) },
    method: "POST",
    operation,
    path: accountPath(accountId, REQUESTS_PATH),
    timeoutMs: REQUEST_TIMEOUT_MS,
  });

  if (status !== httpStatus.CREATED) {
    throw new UnipileError(`Unipile ${operation} didn't say that the request was sent`, { status });
  }
}

export async function cancelRequest(accountId: string, requestId: string): Promise<void> {
  await askUnipile({
    method: "POST",
    operation: "relation_request_cancel",
    path: accountPath(accountId, `${REQUESTS_PATH}/${encodeURIComponent(requestId)}/cancel`),
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
}

export async function visitProfile(accountId: string, visitToken: string): Promise<void> {
  const params = new URLSearchParams({ token: visitToken });
  await askUnipile({
    method: "POST",
    operation: "profile_visit",
    path: accountPath(accountId, `/users/visit-profile?${params.toString()}`),
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
}

function isFollowedAlready(err: unknown): boolean {
  return err instanceof UnipileError && (err.type === CONFLICT || err.says(ALREADY_FOLLOWED));
}

export async function followPerson(accountId: string, personId: string): Promise<void> {
  try {
    await askUnipile({
      method: "POST",
      operation: "follow",
      path: accountPath(accountId, `/users/me/follow/${encodeURIComponent(personId)}`),
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (err) {
    if (!isFollowedAlready(err)) {
      throw err;
    }
  }
}

export function isLimitReached(err: unknown): boolean {
  return err instanceof UnipileError && err.type === LIMIT_REACHED;
}

export function requestRefusalOf(err: unknown): RequestRefusal | null {
  if (!(err instanceof UnipileError)) {
    return null;
  }

  if (err.says(ABOUT_THE_NOTE)) {
    return "note_refused";
  }

  if (isLimitReached(err)) {
    return "limit_reached";
  }

  if (err.type === CONFLICT && err.says(ALREADY_ASKED)) {
    return "already_asked";
  }

  return err.type === UNPROCESSABLE && err.says(ASKED_RECENTLY) ? "asked_recently" : null;
}

export async function findRequestTo(accountId: string, personId: string): Promise<string | null> {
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

    const request = answer.data.find(({ user }) => user.id === personId);

    if (request !== undefined) {
      return request.id;
    }

    seen += answer.data.length;
    const isEnd = !answer.next_cursor && (cursor !== null || answer.data.length === 0);

    if (isEnd && seen >= (answer.total_count ?? 0)) {
      return null;
    }

    if (isEnd) {
      break;
    }

    cursor = answer.next_cursor ?? null;
  }

  throw new Error(`Unipile ${operation} is too short to say that someone wasn't asked`);
}
