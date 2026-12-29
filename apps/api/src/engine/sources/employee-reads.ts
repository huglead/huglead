import type { SignalQuery } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { reserveMonthlyForQuery } from "../monthly-cap.js";
import { noneIfOptedOut } from "../own-read.js";
import { ReadRefusedError } from "../read-refused.js";
import { settledTreg } from "../reserved-treg.js";
import { VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, type TregCaller } from "../vendors/treg.js";

export interface CompetitorQuery extends SignalQuery {
  spec: Extract<SignalQuery["spec"], { type: "competitor" }>;
}

export interface EmployeesRun {
  queryId: string;
  runId: string;
}

/** Reads one list after another, until the money for them is refused. */
export interface ListReads {
  isStopped: () => boolean;
  /** An empty list stands for one that could not be read. */
  read: <T>(list: () => Promise<T[]>) => Promise<T[]>;
  settle: () => Promise<void>;
}

/** What one step can go on with: any read, or no fewer than half of them. */
export type NeededReads = "any" | "half";

interface FailedReads extends EmployeesRun {
  failures: readonly VendorError[];
  needed: NeededReads;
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

function isLost({ failures, needed, tried }: FailedReads): boolean {
  return needed === "half" ? failures.length * 2 > tried : failures.length === tried;
}

/**
 * Fails the job when too few reads passed to go on, and once for each step when one of them may
 * pass the next time: a repeated job pays nothing twice. After that it goes on without the reads
 * that failed, or what the others cost would be lost.
 */
export async function settleFailures(reads: FailedReads): Promise<void> {
  const { failures, phase, queryId, runId } = reads;
  const passing = failures.find(({ retryable }) => retryable);
  const retryKey = `engine:competitor-employees-retry:${phase}:${queryId}:${runId}`;

  if (failures.length === 0) {
    return;
  }

  if (isLost(reads) || (passing !== undefined && (await claimOnce(retryKey, time.ONE_DAY)))) {
    throw passing ?? failures[0];
  }

  for (const err of failures) {
    reportError(err, { extra: { phase, queryId } });
  }
}

export function listReads(run: EmployeesRun, phase: string): ListReads {
  const failures: VendorError[] = [];
  let isStopped = false;
  let tried = 0;

  return {
    isStopped: () => isStopped,
    read: async (list) => {
      if (isStopped) {
        return [];
      }

      tried += 1;

      try {
        return await noneIfOptedOut(list);
      } catch (err) {
        if (isBalanceRefusal(err)) {
          isStopped = true;
          await reportEmptyBalance(err);
        } else if (err instanceof ReadRefusedError) {
          isStopped = true;
        } else {
          failures.push(failedRead(err));
        }

        return [];
      }
    },
    settle: async () => settleFailures({ ...run, failures, needed: "any", phase, tried }),
  };
}
