import { type ContentAccountPlace, type HeldContentAccount, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportFailure } from "../report-failure.js";
import { deleteAccount } from "../vendors/adaptlypost.js";
import { forEachAccount } from "./each-account.js";

const UNDO_MS = time.TWO_MINUTES;
const ROUNDS_PER_RUN = 2;

type ClaimedAccount = Pick<HeldContentAccount, "adaptlyAccountId" | "id">;

async function deleteClaimedAccount(account: ClaimedAccount): Promise<void> {
  await deleteAccount(account.adaptlyAccountId);
  await repositories.contentAccount.forget(account);
}

export async function tryToDeleteClaimedAccount(account: ClaimedAccount): Promise<void> {
  await reportFailure("content_account_delete", async () => deleteClaimedAccount(account), {
    accountId: account.id,
  });
}

export async function deleteRemovedAccountsOf(place: ContentAccountPlace): Promise<void> {
  const now = new Date();
  await repositories.contentAccount.claimRemoved({ ...place, at: now, removedUntil: now });
  await forEachAccount(
    async (page) => repositories.contentAccount.listClaimed({ ...place, ...page }),
    deleteClaimedAccount,
  );
}

export async function finishRemovedContentAccounts(now: Date = new Date()): Promise<void> {
  await repositories.contentAccount.releaseWithoutMember(now);
  await repositories.contentAccount.claimRemoved({
    at: now,
    removedUntil: new Date(now.getTime() - UNDO_MS),
  });

  for (let round = 0; round < ROUNDS_PER_RUN; round += 1) {
    await forEachAccount(
      async (page) => repositories.contentAccount.listClaimed(page),
      tryToDeleteClaimedAccount,
    );
  }
}
