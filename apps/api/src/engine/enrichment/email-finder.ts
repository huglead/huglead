import * as z from "zod";
import { engineConstants } from "../constants.js";
import { decodedUrl, profileHash } from "../person.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { COST_MICROS_PER_USD } from "../vendors/treg.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import { EmailSchema } from "./people.js";
import { type AskedFor, askFinder } from "./treg-finder.js";

export interface FoundEmail {
  email: string | null;
  name: string | null;
}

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

export async function findEmail(
  linkedinUrl: string,
  asked: AskedFor,
  recordUsage: RecordUsage,
): Promise<FoundEmail> {
  const answer = await askFinder(
    {
      endpoint: "treg.people.email.find",
      item: "email",
      maxCostUsd: emailCap.maxCostMicros / COST_MICROS_PER_USD,
      params: { linkedin_url: decodedUrl(linkedinUrl) },
      phase: "email_finder",
      schema: FinderAnswerSchema,
      subject: profileHash(linkedinUrl),
      timeoutMs: emailTimeoutMs,
    },
    asked,
    recordUsage,
  );
  const output = answer?.output ?? null;

  if (output === null || output.email === null || answer?._treg?.verification?.verdict !== PASSED) {
    return NO_EMAIL;
  }

  const { email, first_name: first, last_name: last } = output;
  return { email, name: cleanUntrustedField([first, last].filter(Boolean).join(" ")) };
}
