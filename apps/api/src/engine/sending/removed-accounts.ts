import { type RemovedAccountFilter, repositories, type SendingAccount } from "@huglead/db";
import { runInBackground } from "../../lib/background.js";
import { reportFailure } from "../report-failure.js";
import { pauseAbandoned } from "../sequences/pause-abandoned.js";
import { deleteAccount } from "../vendors/unipile.js";

const DELETIONS_AT_ONCE = 10;

type RemovedAccount = Pick<SendingAccount, "id"> & { unipileAccountId: string };

export async function deleteRemovedAccount({
  id,
  unipileAccountId,
}: RemovedAccount): Promise<void> {
  await reportFailure(
    "sending_account_delete",
    async () => {
      await deleteAccount(unipileAccountId);
      await repositories.sendingAccount.forgetAccount(unipileAccountId, new Date());
    },
    { sendingAccountId: id },
  );
}

export async function deleteRemovedAccounts(filter: RemovedAccountFilter = {}): Promise<void> {
  let after = "";
  let deleted = DELETIONS_AT_ONCE;

  while (deleted === DELETIONS_AT_ONCE) {
    const accounts = await repositories.sendingAccount.listRemoved({
      ...filter,
      after,
      limit: DELETIONS_AT_ONCE,
    });
    await Promise.all(accounts.map(deleteRemovedAccount));
    after = accounts.at(-1)?.id ?? after;
    deleted = accounts.length;
  }
}

export function deleteRemovedInBackground(filter: RemovedAccountFilter): void {
  runInBackground(deleteRemovedAccounts(filter), { phase: "sending_accounts_delete" });
}

export async function finishRemovedAccounts(now: Date = new Date()): Promise<void> {
  await repositories.sendingAccount.releaseWithoutMember(now);
  await pauseAbandoned();
  await deleteRemovedAccounts();
}
