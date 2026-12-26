import { type OrganizationCostReservation, repositories } from "@huglead/db";
import { engineConstants } from "./constants.js";
import { reportFailure } from "./report-failure.js";
import type { ProviderUsageInput, RecordUsage } from "./usage.js";
import { VendorError } from "./vendor-error.js";

interface CappedCall extends Omit<OrganizationCostReservation, "capMicros" | "now" | "since"> {
  monthlyMaxMicros: number;
}

export async function reserveMonthly({
  monthlyMaxMicros: capMicros,
  ...call
}: CappedCall): Promise<boolean> {
  const now = new Date();
  const since = new Date(now.getTime() - engineConstants.budgetWindowMs);

  return repositories.providerUsage.reserveOrganizationCost({ ...call, capMicros, now, since });
}

export async function settledRead<T>(
  reservation: string,
  phase: string,
  read: (recordUsage: RecordUsage) => Promise<T>,
): Promise<T> {
  let cost: Pick<ProviderUsageInput, "costMicros" | "units"> | null = { costMicros: 0, units: 0 };

  try {
    return await read(async ({ costMicros, units }) => {
      cost = { costMicros, units };
    });
  } catch (err) {
    if (err instanceof VendorError && err.code === "unreachable") {
      cost = null;
    }

    throw err;
  } finally {
    await reportFailure(phase, async () => {
      if (cost !== null) {
        await repositories.providerUsage.settleCost(reservation, cost);
      }
    });
  }
}
