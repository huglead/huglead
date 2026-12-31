import { type HeldContentAccount, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { once } from "../../lib/once.js";
import { forEachRow } from "../each-row.js";
import { listAccounts } from "../vendors/adaptlypost.js";

const ATTEMPT_KEPT_MS = time.ONE_DAY;
const ATTEMPT_OVER_MS = 2 * time.ONE_HOUR;

function accountCorrector(): (account: HeldContentAccount) => Promise<void> {
  const readSince = new Date();
  const read = once(listAccounts);

  return async ({ adaptlyAccountId, id, isCompanyPage, name, status }) => {
    const accounts = await read();
    const found = accounts.find((account) => account.id === adaptlyAccountId);

    if (found === undefined) {
      await repositories.contentAccount.forgetGone(id, readSince);
    } else if (
      found.isCompanyPage !== isCompanyPage ||
      found.name !== name ||
      found.status !== status
    ) {
      const facts = {
        isCompanyPage: found.isCompanyPage,
        name: found.name,
        status: found.status,
      };
      await repositories.contentAccount.saveFacts(id, facts, readSince);
    }
  };
}

export async function checkContentAccount(id: string): Promise<void> {
  const account = await repositories.contentAccount.findConnectedById(id);

  if (account !== null) {
    await accountCorrector()(account);
  }
}

export async function checkContentAccounts(now: Date = new Date()): Promise<void> {
  const { contentAccount } = repositories;
  await contentAccount.deleteWithoutAccount(new Date(now.getTime() - ATTEMPT_KEPT_MS));
  await contentAccount.forgetKnown(new Date(now.getTime() - ATTEMPT_OVER_MS));
  await forEachRow(async (page) => contentAccount.listAllConnected(page), accountCorrector());
}
