import type { HeldContentAccount } from "@huglead/db";

const ACCOUNTS_AT_ONCE = 10;

interface AccountPage {
  after: string;
  limit: number;
}

export async function forEachAccount(
  list: (page: AccountPage) => Promise<HeldContentAccount[]>,
  run: (account: HeldContentAccount) => Promise<void>,
): Promise<void> {
  let after = "";
  let listed = ACCOUNTS_AT_ONCE;

  while (listed === ACCOUNTS_AT_ONCE) {
    const accounts = await list({ after, limit: ACCOUNTS_AT_ONCE });
    await Promise.all(accounts.map(run));
    after = accounts.at(-1)?.id ?? after;
    listed = accounts.length;
  }
}
