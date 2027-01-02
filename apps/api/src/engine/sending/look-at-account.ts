import {
  repositories,
  type SendingAccount,
  type SendingAccountFacts,
  SendingAccountStatus,
} from "@huglead/db";
import { reportMessage } from "../../lib/error-reporting.js";
import { pauseAbandoned } from "../sequences/pause-abandoned.js";
import { isAccountGone, readAccount } from "../vendors/unipile.js";

type AddedAccount = Pick<SendingAccount, "connectedAt" | "id"> & { unipileAccountId: string };

export async function lookAtAccount({
  connectedAt,
  id,
  unipileAccountId,
}: AddedAccount): Promise<void> {
  const startedAt = new Date();
  let facts: SendingAccountFacts;

  try {
    facts = await readAccount(unipileAccountId);
  } catch (err) {
    if (connectedAt === null || !isAccountGone(err)) {
      throw err;
    }

    await repositories.sendingAccount.forgetAccount(unipileAccountId, startedAt);
    await pauseAbandoned();
    return;
  }

  if (facts.status === SendingAccountStatus.locked) {
    reportMessage("Unipile locked a sending account", "error", { extra: { sendingAccountId: id } });
  }

  await repositories.sendingAccount.saveCheck(id, { facts, startedAt, unipileAccountId });
}
