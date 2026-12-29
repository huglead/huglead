import { LeadMessageFailure } from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import { UnipileError } from "../vendors/unipile.js";

const SIGNED_OUT: ReadonlySet<string> = new Set([
  "provider/invalid_authorization",
  "provider/invalid_credentials",
]);

const MAY_HAVE_BEEN_SENT =
  /^provider\/(?:\w*error|\w*timeout|service_unavailable|too_many_requests)$/;

const REFUSED = /^provider\/|^api\/invalid_parameters$/;

export class NotSentError extends Error {
  public readonly failure: LeadMessageFailure;

  public constructor(failure: LeadMessageFailure, cause?: unknown) {
    super(`Nothing was sent: ${failure}`, { cause });
    this.name = "NotSentError";
    this.failure = failure;
  }
}

export async function beforeSending<T>(prepare: () => Promise<T>): Promise<T> {
  try {
    return await prepare();
  } catch (err) {
    throw failureOf(err) === null ? new NotSentError(LeadMessageFailure.unavailable, err) : err;
  }
}

export function failureOf(err: unknown): LeadMessageFailure | null {
  if (err instanceof NotSentError) {
    return err.failure;
  }

  if (!(err instanceof UnipileError) || err.status === null || err.type === null) {
    return null;
  }

  const { status, type } = err;
  const isRefusal =
    status >= httpStatus.BAD_REQUEST &&
    status < httpStatus.INTERNAL_SERVER_ERROR &&
    status !== httpStatus.REQUEST_TIMEOUT;

  if (!isRefusal || MAY_HAVE_BEEN_SENT.test(type)) {
    return null;
  }

  if (SIGNED_OUT.has(type)) {
    return LeadMessageFailure.signed_out;
  }

  return REFUSED.test(type) ? LeadMessageFailure.refused : LeadMessageFailure.unavailable;
}
