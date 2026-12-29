import { repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { EVENTS_KEPT_MS } from "../vendors/unipile-webhook.js";
import { deleteRemovedAccounts } from "./removed-accounts.js";

const ATTEMPT_LIFETIME_MS = time.ONE_HOUR;
const ATTEMPT_KEPT_MS = EVENTS_KEPT_MS + ATTEMPT_LIFETIME_MS;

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

export async function endOldAttempts(now: Date = new Date()): Promise<void> {
  const { sendingAccount } = repositories;

  await sendingAccount.releaseUnproven({
    attemptedUntil: openAttemptsSince(now),
    removedAt: now,
  });
  await deleteRemovedAccounts({ removedSince: now });
  await sendingAccount.deleteAttemptsWithoutAccount(new Date(now.getTime() - ATTEMPT_KEPT_MS));
}
