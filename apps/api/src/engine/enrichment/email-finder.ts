import { httpStatus, time } from "@huglead/shared/constants";
import * as z from "zod";
import { reportError } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { decodedUrl, profileHash } from "../person.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, tregClient } from "../vendors/treg.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import { isUnanswered } from "./contact-ask.js";
import { EmailSchema } from "./people.js";

export interface FoundEmail {
  email: string | null;
  name: string | null;
}

interface EmailClues {
  leadId: string;
  linkedinUrl: string;
  requestedAt: Date;
}

const ENDPOINT = "treg.people.email.find";
const PASSED = "valid";
const NO_EMAIL: FoundEmail = { email: null, name: null };

const { email: emailCap, emailTimeoutMs } = engineConstants.contactSearch;

const FinderAnswerSchema = z.object({
  output: z
    .object({
      email: EmailSchema,
      first_name: OptionalTextSchema,
      last_name: OptionalTextSchema,
    })
    .nullish(),
  _treg: z
    .object({
      verification: z.object({ verdict: OptionalTextSchema }).nullable().catch(null),
    })
    .nullable()
    .catch(null),
});

type FinderAnswer = z.infer<typeof FinderAnswerSchema>;

function checkedEmailOf({ _treg: check, output }: FinderAnswer): FoundEmail {
  if (output == null || output.email === null || check?.verification?.verdict !== PASSED) {
    return NO_EMAIL;
  }

  const { email, first_name: first, last_name: last } = output;
  return { email, name: cleanUntrustedField([first, last].filter(Boolean).join(" ")) };
}

function isMiss({ code, status }: VendorError): boolean {
  const hasOptedOut = status === httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS;
  return hasOptedOut || (status === httpStatus.NOT_FOUND && code === null);
}

export async function findEmail(
  { leadId, linkedinUrl, requestedAt }: EmailClues,
  recordUsage: RecordUsage,
): Promise<FoundEmail> {
  const day = Math.floor(requestedAt.getTime() / time.ONE_DAY);
  const attempt = { id: profileHash(linkedinUrl), nextRunAt: new Date(day * time.ONE_DAY) };

  try {
    const answer = await tregClient(attempt, recordUsage).request({
      endpoint: ENDPOINT,
      method: "POST",
      params: { linkedin_url: decodedUrl(linkedinUrl) },
      maxCostUsd: emailCap.maxCostMicros / COST_MICROS_PER_USD,
      item: "email",
      schema: FinderAnswerSchema,
      timeoutMs: emailTimeoutMs,
    });

    return answer === null ? NO_EMAIL : checkedEmailOf(answer);
  } catch (err) {
    if (err instanceof VendorError && isMiss(err)) {
      return NO_EMAIL;
    }

    if (isUnanswered(err)) {
      throw err;
    }

    reportError(err, { extra: { leadId, phase: "email_finder" } });
    return NO_EMAIL;
  }
}
