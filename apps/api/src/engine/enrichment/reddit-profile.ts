import { time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import { reportMessage } from "../../lib/error-reporting.js";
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
import {
  type AccountAnswer,
  AccountAnswerSchema,
  type AccountFact,
  joinedAtOf,
  karmaOf,
} from "./reddit-account.js";

interface ProfileRead {
  leadId: string;
  profileUrl: string;
  recordUsage: RecordUsage;
}

interface AccountFacts {
  joinedAt: AccountFact<Date>;
  karma: AccountFact<number>;
}

const { maxCostMicros, monthlyMaxMicros, operation } = engineConstants.profileLookups.reddit;
const NO_SUCH_ACCOUNT = "NOT_FOUND";
const SHOWN_ACCOUNT_FACTS = ["[data-testid=karma-number]", "[data-testid=cake-day]"];

const UserAnswerSchema = z.object({
  html: z.object({ data: OptionalTextSchema }).catch({ data: null }),
  parsed: z.discriminatedUnion("success", [
    z.object({
      success: z.literal(true),
      data: z.object({
        user: AccountAnswerSchema.extend({
          avatar_url: OptionalTextSchema,
          bio: OptionalTextSchema,
          is_suspended: z.boolean().nullable().catch(null),
        }),
      }),
    }),
    z.object({ success: z.literal(false), error_code: z.string().nullish() }),
  ]),
});

function accountFacts(
  user: AccountAnswer & { is_suspended: boolean | null },
  page: string | null,
  leadId: string,
): AccountFacts {
  const facts = { joinedAt: joinedAtOf(user, page), karma: karmaOf(user, page) };
  const states = [facts.joinedAt.state, facts.karma.state];

  if (states.includes("unexpected") || (user.is_suspended !== true && states.includes("missing"))) {
    reportMessage("A Reddit account was read without a usable karma or join date", "warning", {
      extra: { joinedAt: facts.joinedAt.state, karma: facts.karma.state, leadId },
    });
  }

  return facts;
}

async function readProfile({
  leadId,
  profileUrl,
  recordUsage,
}: ProfileRead): Promise<ProfileAnswer> {
  let isFree = false;
  const client = contextDevClient(async (usage) => {
    isFree = usage.costMicros === 0;
    await recordUsage(usage);
  });
  const { html, parsed } = await client.request({
    operation,
    highestCredits: maxCostMicros / COST_MICROS_PER_CREDIT,
    method: "POST",
    path: "/web/scrape",
    body: {
      url: profileUrl,
      formats: { html: true, parse: true },
      parseParams: { type: "prebuilt", parser: "reddit-user", limit: 1 },
      sharedParams: { includeSelectors: SHOWN_ACCOUNT_FACTS },
      timeoutOpts: { milliseconds: time.ONE_MINUTE, behavior: "return-partial" },
      maxAgeMs: 0,
    },
    schema: UserAnswerSchema,
  });

  if (parsed.success) {
    const { user } = parsed.data;
    const { joinedAt, karma } = accountFacts(user, html.data, leadId);

    return {
      ...NOTHING_FOUND,
      avatarUrl: user.avatar_url,
      headline: user.bio,
      redditJoinedAt: joinedAt.value,
      redditKarma: karma.value,
      redditKarmaReadAt: karma.value === null ? null : new Date(),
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
    return readProfile({
      leadId,
      profileUrl,
      recordUsage: usageRecorder({ leadId, productId }),
    });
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
        readProfile({ leadId, profileUrl, recordUsage }),
      )
    : "not_asked";
}
