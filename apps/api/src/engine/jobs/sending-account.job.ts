import { repositories } from "@huglead/db";
import { reportMessage } from "../../lib/error-reporting.js";
import type { EngineMessageOf } from "../messages.js";
import { connectIfProven } from "../sending/attempts.js";
import { lookAtAccount } from "../sending/look-at-account.js";

export async function accountAddedJob({
  sendingAccountId,
  unipileAccountId,
}: EngineMessageOf<"sending.added">): Promise<void> {
  const { sendingAccount } = repositories;
  await sendingAccount.recordAccount(sendingAccountId, { addedAt: new Date(), unipileAccountId });
  const account = await sendingAccount.findById(sendingAccountId);

  if (account?.unipileAccountId !== unipileAccountId) {
    reportMessage("A second account came for one sending attempt", "warning", {
      extra: { sendingAccountId },
    });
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

  if (account && unipileAccountId) {
    await lookAtAccount({ ...account, unipileAccountId });
  }
}
