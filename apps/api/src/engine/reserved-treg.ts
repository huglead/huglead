import { repositories, type SignalQuery } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { reportError } from "../lib/error-reporting.js";
import { reserveMonthly } from "./monthly-cap.js";
import { type TregClient, tregClient } from "./vendors/treg.js";

const REPEATED_WITHIN_MS = time.ONE_DAY;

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

/**
 * A call that a repeated job makes again needs no more money than its first try booked: treg answers
 * it from memory. Refusing it would lose what was paid for.
 */
export async function settledTreg({
  attempt,
  calls,
  maxCostMicros,
  reservation,
  reserve,
}: SettledTregInput): Promise<TregClient | null> {
  const earlier = await repositories.providerUsage.findById(reservation);
  const mayOweEarlierCall = earlier !== null && earlier.costMicros > 0;
  const isRepeated =
    mayOweEarlierCall && Date.now() - earlier.createdAt.getTime() < REPEATED_WITHIN_MS;

  if (!isRepeated && !(await reserve())) {
    return null;
  }

  const mostMicros = isRepeated ? earlier.costMicros : Number.POSITIVE_INFINITY;
  const cost = { costMicros: maxCostMicros, units: 0 };
  const treg: TregClient = tregClient(attempt, async ({ units, ...answer }) => {
    const { costMicros, isCostUnknown = false, replayedCostMicros } = answer;
    const isCostKnown =
      !isCostUnknown && !treg.isReplay() && (costMicros > 0 || !mayOweEarlierCall);
    const knownMicros = isCostKnown ? costMicros : replayedCostMicros;
    cost.costMicros -= knownMicros === undefined ? 0 : maxCostMicros / calls - knownMicros;
    cost.units += units;
    await settle(reservation, { ...cost, costMicros: Math.min(cost.costMicros, mostMicros) });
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
