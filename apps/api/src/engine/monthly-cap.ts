import {
  type OrganizationCostReservation,
  type QueryCostReservation,
  repositories,
} from "@huglead/db";
import { engineConstants } from "./constants.js";
import { reportFailure } from "./report-failure.js";
import type { RecordUsage } from "./usage.js";
import { VendorError } from "./vendor-error.js";

interface CappedCall extends Omit<OrganizationCostReservation, "capMicros" | "now" | "since"> {
  monthlyMaxMicros: number;
}

interface CappedQueryCall extends Omit<QueryCostReservation, "capMicros" | "now" | "since"> {
  monthlyMaxMicros: number;
}

export interface MonthlyCap {
  maxCostMicros: number;
  monthlyMaxMicros: number;
  operation: string;
}

type RefusedCall = Partial<Pick<CappedCall, "leadId" | "productId" | "queryId">> &
  Pick<CappedCall, "operation">;

export function logMonthlyLimit({ leadId, operation, productId, queryId }: RefusedCall): void {
  console.log(
    JSON.stringify({ message: "monthly_limit_reached", operation, productId, queryId, leadId }),
  );
}

export async function isMonthlyCapReached(
  organizationId: string,
  { maxCostMicros, monthlyMaxMicros, operation }: MonthlyCap,
): Promise<boolean> {
  const spentMicros = await repositories.providerUsage.costOfOrganization({
    operation,
    organizationId,
    since: new Date(Date.now() - engineConstants.budgetWindowMs),
  });

  return spentMicros + maxCostMicros > monthlyMaxMicros;
}

export async function reserveMonthly({
  monthlyMaxMicros: capMicros,
  ...call
}: CappedCall): Promise<boolean> {
  const now = new Date();
  const since = new Date(now.getTime() - engineConstants.budgetWindowMs);

  const isReserved = await repositories.providerUsage.reserveOrganizationCost({
    ...call,
    capMicros,
    now,
    since,
  });

  if (!isReserved) {
    logMonthlyLimit(call);
  }

  return isReserved;
}

export async function reserveMonthlyForQuery({
  monthlyMaxMicros: capMicros,
  ...call
}: CappedQueryCall): Promise<boolean> {
  const now = new Date();
  const since = new Date(now.getTime() - engineConstants.budgetWindowMs);
  const isReserved = await repositories.providerUsage.reserveQueryCost({
    ...call,
    capMicros,
    now,
    since,
  });

  if (!isReserved) {
    logMonthlyLimit(call);
  }

  return isReserved;
}

export async function settledRead<T>(
  reservation: string,
  phase: string,
  read: (recordUsage: RecordUsage) => Promise<T>,
): Promise<T> {
  const cost = { costMicros: 0, units: 0 };
  let isCostKnown = true;

  try {
    return await read(async ({ costMicros, units }) => {
      cost.costMicros += costMicros;
      cost.units += units;
    });
  } catch (err) {
    isCostKnown = !(err instanceof VendorError && err.isCostUnknown);
    throw err;
  } finally {
    await reportFailure(phase, async () => {
      if (isCostKnown) {
        await repositories.providerUsage.settleCost(reservation, cost);
      }
    });
  }
}
