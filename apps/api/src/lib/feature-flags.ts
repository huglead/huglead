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

export type FeatureFlag = "send-from-huglead";

export interface FlagUser {
  email: string;
  id: string;
}

const FlagsAnswerSchema = z.object({
  errorsWhileComputingFlags: z.boolean().default(false),
  flags: z.record(z.string(), z.unknown()),
});

const FlagSchema = z.object({ enabled: z.boolean() });

async function askPosthog(key: string, flag: FeatureFlag, user: FlagUser): Promise<boolean> {
  const response = await fetch(FLAGS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      distinct_id: user.id,
      person_properties: { email: user.email },
    }),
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

export async function isFeatureOn(flag: FeatureFlag, user: FlagUser): Promise<boolean> {
  if (env.FEATURE_FLAGS_ON.includes(flag)) {
    return true;
  }

  if (env.POSTHOG_KEY === undefined) {
    return false;
  }

  const claimKey = `feature:${flag}:${user.id}`;

  try {
    const kept = await readClaim(claimKey);

    if (kept !== null) {
      return kept === ON;
    }

    const isOn = await askPosthog(env.POSTHOG_KEY, flag, user);
    runInBackground(replaceClaim(claimKey, KEPT_MS, isOn ? ON : OFF), {
      phase: "feature_flag_keep",
    });

    return isOn;
  } catch (err) {
    reportError(err, { extra: { phase: "feature_flag", flag } });
    return false;
  }
}
