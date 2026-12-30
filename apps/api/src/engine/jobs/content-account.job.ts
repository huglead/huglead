import { checkContentAccount } from "../content-accounts/check-accounts.js";
import type { EngineMessageOf } from "../messages.js";

export async function contentAccountJob({
  accountId,
}: EngineMessageOf<"content.account">): Promise<void> {
  await checkContentAccount(accountId);
}
