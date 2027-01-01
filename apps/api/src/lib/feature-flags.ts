import { timeoutSignal } from "@huglead/async-utils";
import { posthogConfig, time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../env.js";
import { runInBackground } from "./background.js";
import { readClaim, replaceClaim } from "./claims.js";
import { reportError } from "./error-reporting.js";

const FLAGS_URL = `https://${posthogConfig.INGEST_HOST}/flags?v=2`;
const FLAGS_TIMEOUT_MS = 2 * time.ONE_SECOND;
const KEPT_MS = time.ONE_MINUTE;
const ON = "on";
const OFF = "off";

export type FeatureFlag = "campaign-sequence" | "free-content" | "send-from-huglead";

const SEQUENCE_FLAGS: readonly FeatureFlag[] = ["campaign-sequence", "send-from-huglead"];

const FlagsAnswerSchema = z.object({
  errorsWhileComputingFlags: z.boolean().default(false),
  flags: z.record(z.string(), z.unknown()),
});

const FlagSchema = z.object({ enabled: z.boolean() });

async function askPosthog(key: string, flag: FeatureFlag, userId: string): Promise<boolean> {
  const response = await fetch(FLAGS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, distinct_id: userId }),
    signal: timeoutSignal(FLAGS_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`PostHog flags answered HTTP ${String(response.status)}`);
  }

  const { errorsWhileComputingFlags, flags } = FlagsAnswerSchema.parse(await response.json());
  const answer = flags[flag];

  if (answer !== undefined) {
    return FlagSchema.parse(answer).enabled;
  }

  if (errorsWhileComputingFlags) {
    throw new Error("PostHog could not compute a flag");
  }

  return false;
}

/** Rejects when nobody can say, for callers that are tried again later. */
async function isFeatureOnOrThrow(flag: FeatureFlag, userId: string): Promise<boolean> {
  if (env.FEATURE_FLAGS_ON.includes(flag)) {
    return true;
  }

  if (env.POSTHOG_KEY === undefined) {
    return false;
  }

  const claimKey = `feature:${flag}:${userId}`;
  const kept = await readClaim(claimKey);

  if (kept !== null) {
    return kept === ON;
  }

  const isOn = await askPosthog(env.POSTHOG_KEY, flag, userId);
  runInBackground(replaceClaim(claimKey, KEPT_MS, isOn ? ON : OFF), {
    phase: "feature_flag_keep",
  });

  return isOn;
}

/** Is off when nobody can say. */
export async function isFeatureOn(flag: FeatureFlag, userId: string): Promise<boolean> {
  try {
    return await isFeatureOnOrThrow(flag, userId);
  } catch (err) {
    reportError(err, { extra: { phase: "feature_flag", flag } });
    return false;
  }
}

async function areOn(
  isOn: typeof isFeatureOn,
  flags: readonly FeatureFlag[],
  userId: string,
): Promise<boolean> {
  const answers = await Promise.all(flags.map(async (flag) => isOn(flag, userId)));
  return answers.every(Boolean);
}

/** Is off when nobody can say. */
export async function isSequenceOn(userId: string): Promise<boolean> {
  return areOn(isFeatureOn, SEQUENCE_FLAGS, userId);
}

/** Rejects when nobody can say, for what would be lost if that counted as off. */
export async function isSequenceOnOrThrow(userId: string): Promise<boolean> {
  return areOn(isFeatureOnOrThrow, SEQUENCE_FLAGS, userId);
}
