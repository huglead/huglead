import { repositories, type SignalQuery } from "@huglead/db";
import { reportError } from "../lib/error-reporting.js";
import { reserveMonthly } from "./monthly-cap.js";
import { type TregClient, tregClient } from "./vendors/treg.js";

interface SettledTregInput {
  attempt: Pick<SignalQuery, "id" | "nextRunAt">;
  calls: number;
  maxCostMicros: number;
  reservation: string;
  reserve: () => Promise<boolean>;
}

interface ReservedTregInput extends Omit<SettledTregInput, "reserve"> {
  leadId?: string;
  monthlyMaxMicros: number;
  operation: string;
  productId: string;
  queryId?: string;
}

async function settle(
  reservation: string,
  cost: { costMicros: number; units: number },
): Promise<void> {
  try {
    await repositories.providerUsage.settleCost(reservation, cost);
  } catch (err) {
    reportError(err, { extra: { phase: "reserved_treg_cost", reservation, ...cost } });
  }
}

export async function settledTreg({
  attempt,
  calls,
  maxCostMicros,
  reservation,
  reserve,
}: SettledTregInput): Promise<TregClient | null> {
  const earlier = await repositories.providerUsage.findById(reservation);
  const mayOweEarlierCall = earlier !== null && earlier.costMicros > 0;

  if (!(await reserve())) {
    return null;
  }

  const cost = { costMicros: maxCostMicros, units: 0 };
  const treg: TregClient = tregClient(attempt, async ({ costMicros, isCostUnknown, units }) => {
    const isCostKnown =
      isCostUnknown !== true && !treg.isReplay() && (costMicros > 0 || !mayOweEarlierCall);
    cost.costMicros -= isCostKnown ? maxCostMicros / calls - costMicros : 0;
    cost.units += units;
    await settle(reservation, cost);
  });

  return treg;
}

export async function reservedTreg({
  attempt,
  calls,
  reservation,
  ...call
}: ReservedTregInput): Promise<TregClient | null> {
  return settledTreg({
    attempt,
    calls,
    maxCostMicros: call.maxCostMicros,
    reservation,
    reserve: async () => reserveMonthly({ ...call, id: reservation, provider: "treg" }),
  });
}
