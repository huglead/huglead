import { repositories, type SendingAccount } from "@huglead/db";
import { reportMessage } from "../../lib/error-reporting.js";
import type { EngineMessageOf } from "../messages.js";
import { connectIfProven } from "../sending/attempts.js";
import { lookAtAccount } from "../sending/look-at-account.js";
import { deleteRemovedAccount } from "../sending/removed-accounts.js";
import { deleteAccount } from "../vendors/unipile.js";

async function turnAway(attempt: SendingAccount, unipileAccountId: string): Promise<void> {
  const { kind, organizationId, userId } = attempt;
  await repositories.sendingAccount.keepUnwanted({
    kind,
    organizationId,
    removedAt: new Date(),
    state: crypto.randomUUID(),
    unipileAccountId,
    userId,
  });

  const kept = await repositories.sendingAccount.findByUnipileAccountId(unipileAccountId);

  if (kept?.removedAt) {
    await deleteRemovedAccount({ id: kept.id, unipileAccountId });
  }
}

export async function accountAddedJob({
  sendingAccountId,
  unipileAccountId,
}: EngineMessageOf<"sending.added">): Promise<void> {
  const { sendingAccount } = repositories;
  await sendingAccount.recordAccount(sendingAccountId, { addedAt: new Date(), unipileAccountId });
  const account = await sendingAccount.findById(sendingAccountId);

  if (account === null) {
    if ((await sendingAccount.findByUnipileAccountId(unipileAccountId)) === null) {
      await deleteAccount(unipileAccountId);
    }

    return;
  }

  if (account.unipileAccountId !== unipileAccountId) {
    reportMessage("A second account came for one sending attempt", "warning", {
      extra: { sendingAccountId },
    });
    await turnAway(account, unipileAccountId);
    return;
  }

  if (account.removedAt !== null) {
    await deleteRemovedAccount({ id: account.id, unipileAccountId });
    return;
  }

  try {
    await lookAtAccount({ ...account, unipileAccountId });
  } finally {
    await connectIfProven(sendingAccountId);
  }
}

export async function lookAtAccountJob({
  sendingAccountId,
}: EngineMessageOf<"sending.look">): Promise<void> {
  const account = await repositories.sendingAccount.findById(sendingAccountId);
  const unipileAccountId = account?.unipileAccountId;

  if (account?.removedAt === null && unipileAccountId) {
    await lookAtAccount({ ...account, unipileAccountId });
  }
}
