import { time } from "@huglead/shared/constants";
import { claimOnce } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { reserveMonthlyForQuery } from "../monthly-cap.js";
import { ReadRefusedError } from "../read-refused.js";
import { settledTreg } from "../reserved-treg.js";
import { VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, type TregCaller } from "../vendors/treg.js";

export interface EmployeesRun {
  queryId: string;
  runId: string;
}

interface FailedReads extends EmployeesRun {
  failures: readonly VendorError[];
  phase: string;
  tried: number;
}

const { monthlyMaxMicros, operation } = engineConstants.competitorEmployees;

export function reservationsOf(queryId: string, endpoint: string): string {
  return `employees:${queryId}:${endpoint}:`;
}

export function employeesTreg({ queryId, runId }: EmployeesRun): TregCaller {
  return {
    request: async (request) => {
      const { endpoint, item, maxCostUsd } = request;
      const maxCostMicros = Math.round(maxCostUsd * COST_MICROS_PER_USD);
      const reservation = `${reservationsOf(queryId, endpoint)}${runId}:${String(item)}`;
      const treg = await settledTreg({
        attempt: { id: queryId, nextRunAt: new Date(runId) },
        calls: 1,
        maxCostMicros,
        reservation,
        reserve: async () =>
          reserveMonthlyForQuery({
            id: reservation,
            maxCostMicros,
            monthlyMaxMicros,
            operation,
            provider: "treg",
            queryId,
          }),
      });

      if (treg === null) {
        throw new ReadRefusedError(`${operation} reached its monthly ceiling`);
      }

      return treg.request(request);
    },
  };
}

/** The failure of one read, which the others can go on without. */
export function failedRead(err: unknown): VendorError {
  if (!(err instanceof VendorError) || isBalanceRefusal(err)) {
    throw err;
  }

  return err;
}

/**
 * Fails the job when most reads failed, and once when one of them may pass the next time: a repeated
 * job pays nothing twice. After that it goes on without the reads that failed.
 */
export async function settleFailures({
  failures,
  phase,
  queryId,
  runId,
  tried,
}: FailedReads): Promise<void> {
  const passing = failures.find(({ retryable }) => retryable);
  const retryKey = `engine:competitor-employees-retry:${queryId}:${runId}`;

  if (
    failures.length * 2 > tried ||
    (passing !== undefined && (await claimOnce(retryKey, time.ONE_DAY)))
  ) {
    throw passing ?? failures[0];
  }

  for (const err of failures) {
    reportError(err, { extra: { phase, queryId } });
  }
}
