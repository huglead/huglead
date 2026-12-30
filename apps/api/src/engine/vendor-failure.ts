import { reportError, type ReportOptions } from "../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "./balance-refusal.js";
import { isMissingKey, reportMissingKey } from "./missing-key.js";
import type { VendorSecret } from "./sources/registry.js";

export async function reportVendorFailure(
  failure: unknown,
  secret: VendorSecret,
  extra: ReportOptions["extra"],
): Promise<void> {
  if (isMissingKey(failure)) {
    await reportMissingKey(secret);
  } else if (isBalanceRefusal(failure)) {
    await reportEmptyBalance(failure);
  } else {
    reportError(failure, { extra });
  }
}
