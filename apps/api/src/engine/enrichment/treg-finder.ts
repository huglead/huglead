import { httpStatus, time } from "@huglead/shared/constants";
import { reportError } from "../../lib/error-reporting.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { type TregRequest, tregClient } from "../vendors/treg.js";
import { isUnanswered } from "./contact-ask.js";

export interface AskedFor {
  leadId: string;
  requestedAt: Date;
}

interface FinderRequest<T> extends Omit<TregRequest<T>, "method"> {
  phase: string;
  subject: string;
}

function isMiss({ code, status }: VendorError): boolean {
  const hasOptedOut = status === httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS;
  return hasOptedOut || (status === httpStatus.NOT_FOUND && code === null);
}

export async function askFinder<T>(
  { phase, subject, ...request }: FinderRequest<T>,
  { leadId, requestedAt }: AskedFor,
  recordUsage: RecordUsage,
): Promise<T | null> {
  const day = Math.floor(requestedAt.getTime() / time.ONE_DAY);
  const attempt = { id: subject, nextRunAt: new Date(day * time.ONE_DAY) };

  try {
    return await tregClient(attempt, recordUsage).request({ ...request, method: "POST" });
  } catch (err) {
    if (err instanceof VendorError && isMiss(err)) {
      return null;
    }

    if (isUnanswered(err)) {
      throw err;
    }

    reportError(err, { extra: { leadId, phase } });
    return null;
  }
}
