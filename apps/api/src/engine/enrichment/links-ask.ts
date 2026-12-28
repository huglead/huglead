import type { LeadWithContext, UsageProvider } from "@huglead/db";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { hasUsableKey, reportMissingKey } from "../missing-key.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import type { VendorSecret } from "../sources/registry.js";
import type { RecordUsage } from "../usage.js";

type LinksStep = keyof typeof steps;

interface StepVendor {
  provider: UsageProvider;
  secret: VendorSecret;
}

const { check, steps } = engineConstants.redditLinks;

const vendors: Record<LinksStep, StepVendor> = {
  account: { provider: "socialdata", secret: "SOCIALDATA_API_KEY" },
  accountQuestion: { provider: "openrouter", secret: "OPENROUTER_API_KEY" },
  question: { provider: "openrouter", secret: "OPENROUTER_API_KEY" },
};

// One paid call of the check. The job runs once for a lead, so a lost answer is never asked for again: it is
// null, as it is without the key or the budget.
export async function askForLinks<T>(
  { id: leadId, productId }: LeadWithContext,
  step: LinksStep,
  ask: (recordUsage: RecordUsage) => Promise<T>,
): Promise<T | null> {
  const { provider, secret } = vendors[step];

  if (!hasUsableKey(secret)) {
    await reportMissingKey(secret);
    return null;
  }

  const reservation = `lead-links:${leadId}:${step}`;
  const isReserved = await reserveMonthly({
    ...check,
    id: reservation,
    leadId,
    maxCostMicros: steps[step].maxCostMicros,
    productId,
    provider,
  });

  if (!isReserved) {
    return null;
  }

  try {
    return await settledRead(reservation, "lead_links_cost", ask);
  } catch (err) {
    if (isBalanceRefusal(err)) {
      await reportEmptyBalance(err);
    } else {
      reportError(err, { extra: { leadId, phase: `lead_links_${step}` } });
    }

    return null;
  }
}
