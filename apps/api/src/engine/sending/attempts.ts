import { repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";

const ATTEMPT_LIFETIME_MS = time.ONE_HOUR;

export function openAttemptsSince(now: Date): Date {
  return new Date(now.getTime() - ATTEMPT_LIFETIME_MS);
}

export async function connectIfProven(id: string): Promise<boolean> {
  const now = new Date();

  return repositories.sendingAccount.connect(id, {
    attemptedSince: openAttemptsSince(now),
    connectedAt: now,
  });
}
