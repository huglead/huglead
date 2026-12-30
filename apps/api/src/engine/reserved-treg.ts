import { repositories, type SignalQuery } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportError } from "../lib/error-reporting.js";
import { reserveMonthly } from "./monthly-cap.js";
import { type TregClient, tregClient } from "./vendors/treg.js";

export const REPEATED_WITHIN_MS = time.ONE_DAY;

export type Charge = "free" | "paid" | "unknown";

export interface SettledTreg extends TregClient {
  charge: () => Charge;
}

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
}: SettledTregInput): Promise<SettledTreg | null> {
  const earlier = await repositories.providerUsage.findById(reservation);
  const mayOweEarlierCall = earlier !== null && earlier.costMicros > 0;
  const isRepeated =
    mayOweEarlierCall && Date.now() - earlier.createdAt.getTime() < REPEATED_WITHIN_MS;

  if (!isRepeated && !(await reserve())) {
    return null;
  }

  const mostMicros = isRepeated ? earlier.costMicros : Number.POSITIVE_INFINITY;
  const cost = { costMicros: maxCostMicros, units: 0 };
  let charge: Charge = "unknown";
  const treg: TregClient = tregClient(attempt, async ({ units, ...answer }) => {
    const { costMicros, isCostUnknown = false, replayedCostMicros } = answer;
    const isCostKnown =
      !isCostUnknown && !treg.isReplay() && (costMicros > 0 || !mayOweEarlierCall);
    const knownMicros = isCostKnown ? costMicros : replayedCostMicros;
    cost.costMicros -= knownMicros === undefined ? 0 : maxCostMicros / calls - knownMicros;
    cost.units += units;
    const settledMicros = Math.min(cost.costMicros, mostMicros);
    await settle(reservation, { ...cost, costMicros: settledMicros });
    charge = settledMicros === 0 ? "free" : "unknown";

    if (!isCostUnknown && Math.max(costMicros, replayedCostMicros ?? 0) > 0) {
      charge = "paid";
    }
  });

  return { ...treg, charge: () => charge };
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
