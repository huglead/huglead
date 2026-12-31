import { time } from "@huglead/shared/constants";
import { claimOnce } from "../../lib/claims.js";
import { reportMessage } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";

const { warnFrom } = engineConstants.contentAccounts;

export async function warnOfManyAccounts(accounts: number): Promise<void> {
  if (accounts >= warnFrom && (await claimOnce("content:many-accounts", time.ONE_DAY))) {
    reportMessage("AdaptlyPost is filling up: check how many accounts its plan allows", "warning", {
      extra: { accounts },
    });
  }
}
