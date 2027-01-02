import { randomUUID } from "node:crypto";
import * as z from "zod";
import { engineConstants } from "../constants.js";
import { hasUsableKey, reportMissingKey } from "../missing-key.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { type RecordUsage, usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import {
  contextDevClient,
  COST_MICROS_PER_CREDIT,
  RETRYABLE_PARSE_ERRORS,
} from "../vendors/context-dev.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import type { ProfileAnswer, ProfileClues } from "./lead-profile.js";
import { NOTHING_FOUND } from "./people.js";

const { maxCostMicros, monthlyMaxMicros, operation } = engineConstants.profileLookups.reddit;
const NO_SUCH_ACCOUNT = "NOT_FOUND";

const UserAnswerSchema = z.object({
  parsed: z.discriminatedUnion("success", [
    z.object({
      success: z.literal(true),
      data: z.object({
        user: z.object({
          avatar_url: OptionalTextSchema,
          bio: OptionalTextSchema,
          created_at: z.string().pipe(z.coerce.date()).nullable().catch(null),
          is_suspended: z.boolean().nullable().catch(null),
          total_karma: z.int32().nullable().catch(null),
        }),
      }),
    }),
    z.object({ success: z.literal(false), error_code: z.string().nullish() }),
  ]),
});

async function readProfile(profileUrl: string, recordUsage: RecordUsage): Promise<ProfileAnswer> {
  let isFree = false;
  const client = contextDevClient(async (usage) => {
    isFree = usage.costMicros === 0;
    await recordUsage(usage);
  });
  const { parsed } = await client.request({
    operation,
    highestCredits: maxCostMicros / COST_MICROS_PER_CREDIT,
    method: "POST",
    path: "/web/scrape",
    body: {
      url: profileUrl,
      formats: { parse: true },
      parseParams: { type: "prebuilt", parser: "reddit-user", limit: 1 },
      maxAgeMs: 0,
    },
    schema: UserAnswerSchema,
  });

  if (parsed.success) {
    const { user } = parsed.data;

    return {
      ...NOTHING_FOUND,
      avatarUrl: user.avatar_url,
      headline: user.bio,
      redditJoinedAt: user.created_at,
      redditKarma: user.total_karma,
      redditKarmaReadAt: user.total_karma === null ? null : new Date(),
      redditSuspended: user.is_suspended,
    };
  }

  const { error_code: code } = parsed;

  if (code === NO_SUCH_ACCOUNT) {
    return "no_match";
  }

  throw new VendorError(`context_dev ${operation} could not read Reddit: ${code ?? "no code"}`, {
    provider: "context_dev",
    retryable: RETRYABLE_PARSE_ERRORS.has(code),
    isFree,
    code,
  });
}

export async function lookUpRedditProfile({
  leadId,
  productId,
  profileUrl,
}: ProfileClues): Promise<ProfileAnswer> {
  if (!hasUsableKey("CONTEXT_DEV_API_KEY")) {
    await reportMissingKey("CONTEXT_DEV_API_KEY");
    return "not_asked";
  }

  if (currentUnpaidRun() !== undefined) {
    return readProfile(profileUrl, usageRecorder({ leadId, productId }));
  }

  const id = `person:${randomUUID()}`;
  const isReserved = await reserveMonthly({
    id,
    leadId,
    maxCostMicros,
    monthlyMaxMicros,
    operation,
    productId,
    provider: "context_dev",
  });

  return isReserved
    ? settledRead(id, "reddit_profile_cost", async (recordUsage) =>
        readProfile(profileUrl, recordUsage),
      )
    : "not_asked";
}
