import { repositories, type SignalQuery } from "@huglead/db";
import { reportError } from "../lib/error-reporting.js";
import { reserveMonthly } from "./monthly-cap.js";
import { type TregClient, tregClient } from "./vendors/treg.js";

interface ReservedTregInput {
  attempt: Pick<SignalQuery, "id" | "nextRunAt">;
  calls: number;
  leadId?: string;
  maxCostMicros: number;
  monthlyMaxMicros: number;
  operation: string;
  productId: string;
  queryId?: string;
  reservation: string;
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

export async function reservedTreg({
  attempt,
  calls,
  reservation,
  ...call
}: ReservedTregInput): Promise<TregClient | null> {
  const { maxCostMicros } = call;
  const earlier = await repositories.providerUsage.findById(reservation);
  const mayOweEarlierCall = earlier !== null && earlier.costMicros > 0;
  const isReserved = await reserveMonthly({ ...call, id: reservation, provider: "treg" });

  if (!isReserved) {
    return null;
  }

  const cost = { costMicros: maxCostMicros, units: 0 };
  const treg: TregClient = tregClient(attempt, async ({ costMicros, units }) => {
    const isCostKnown = !treg.isReplay() && (costMicros > 0 || !mayOweEarlierCall);
    cost.costMicros -= isCostKnown ? maxCostMicros / calls - costMicros : 0;
    cost.units += units;
    await settle(reservation, cost);
  });

  return treg;
}
