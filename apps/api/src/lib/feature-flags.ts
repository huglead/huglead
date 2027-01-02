import { timeoutSignal } from "@huglead/async-utils";
import { posthogConfig, time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../env.js";
import { runInBackground } from "./background.js";
import { claimOnce, readClaim, replaceClaim } from "./claims.js";
import { reportError } from "./error-reporting.js";

const FLAGS_URL = `https://${posthogConfig.INGEST_HOST}/flags?v=2`;
const FLAGS_TIMEOUT_MS = 2 * time.ONE_SECOND;
const KEPT_MS = time.ONE_MINUTE;
const ON = "on";
const OFF = "off";
const UNKNOWN = "unknown";

export type FeatureFlag = "campaign-sequence" | "mailboxes" | "send-from-huglead";

const FlagsAnswerSchema = z.object({
  errorsWhileComputingFlags: z.boolean().default(false),
  flags: z.record(z.string(), z.unknown()),
});

const FlagSchema = z.object({ enabled: z.boolean() });

function claimKeyOf(flag: FeatureFlag, userId: string): string {
  return `feature:${flag}:${userId}`;
}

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

function keep(saving: Promise<unknown>): void {
  runInBackground(saving, { phase: "feature_flag_keep" });
}

async function askAndKeep(key: string, flag: FeatureFlag, userId: string): Promise<boolean> {
  const claimKey = claimKeyOf(flag, userId);

  try {
    const isOn = await askPosthog(key, flag, userId);
    keep(replaceClaim(claimKey, KEPT_MS, isOn ? ON : OFF));
    return isOn;
  } catch (err) {
    if (flag === "campaign-sequence") {
      keep(claimOnce(claimKey, KEPT_MS, UNKNOWN));
    }

    throw err;
  }
}

async function readFlag(
  flag: FeatureFlag,
  userId: string,
  { asksAgain }: { asksAgain: boolean },
): Promise<boolean> {
  if (env.FEATURE_FLAGS_ON.includes(flag)) {
    return true;
  }

  if (env.POSTHOG_KEY === undefined) {
    return false;
  }

  const kept = await readClaim(claimKeyOf(flag, userId));

  return kept === null || (kept === UNKNOWN && asksAgain)
    ? askAndKeep(env.POSTHOG_KEY, flag, userId)
    : kept === ON;
}

async function isFeatureOnOrThrow(flag: FeatureFlag, userId: string): Promise<boolean> {
  return readFlag(flag, userId, { asksAgain: true });
}

export async function isFeatureOn(flag: FeatureFlag, userId: string): Promise<boolean> {
  try {
    return await readFlag(flag, userId, { asksAgain: false });
  } catch (err) {
    reportError(err, { extra: { phase: "feature_flag", flag } });
    return false;
  }
}

export async function isSequenceOn(userId: string): Promise<boolean> {
  return (
    (await isFeatureOn("campaign-sequence", userId)) && isFeatureOn("send-from-huglead", userId)
  );
}

export async function isSequenceOnOrThrow(userId: string): Promise<boolean> {
  return (
    (await isFeatureOnOrThrow("campaign-sequence", userId)) &&
    isFeatureOnOrThrow("send-from-huglead", userId)
  );
}

export async function areMailboxesOn(userId: string): Promise<boolean> {
  return (await isFeatureOn("mailboxes", userId)) && isFeatureOn("send-from-huglead", userId);
}
