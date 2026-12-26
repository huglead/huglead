import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import type { VendorError } from "../vendor-error.js";

export async function reportWriterFailure(failure: VendorError, leadId: string): Promise<void> {
  if (isMissingKey(failure)) {
    await reportMissingKey("OPENROUTER_API_KEY");
  } else if (isBalanceRefusal(failure)) {
    await reportEmptyBalance(failure);
  } else {
    reportError(failure, { extra: { leadId } });
  }
}
