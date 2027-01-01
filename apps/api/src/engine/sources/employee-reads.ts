import { repositories, type SignalQuery } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { reserveMonthlyForQuery } from "../monthly-cap.js";
import { noneIfOptedOut } from "../own-read.js";
import { ReadRefusedError, unlessRefused } from "../read-refused.js";
import { type Charge, settledTreg } from "../reserved-treg.js";
import { failedForFree, VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, type TregCaller } from "../vendors/treg.js";

export interface CompetitorQuery extends SignalQuery {
  spec: Extract<SignalQuery["spec"], { type: "competitor" }>;
}

export interface EmployeesRun {
  queryId: string;
  runId: string;
}

export interface EmployeesTry extends EmployeesRun {
  isLastTry: boolean;
}

export interface EmployeesTreg extends TregCaller {
  charge: () => Charge;
}

export interface ListReads {
  read: <T>(list: () => Promise<T[]>) => Promise<T[] | null>;
  settle: () => Promise<void>;
}

export type NeededReads = "any" | "half";

interface ReadCount {
  needed: NeededReads;
  read: number;
  tried: number;
}

interface FailedReads extends EmployeesTry, Omit<ReadCount, "read"> {
  failures: readonly VendorError[];
  phase: string;
}

const {
  competitorEmployees: { monthlyMaxMicros, operation },
  triesPerJob,
} = engineConstants;

export function reservationsOf(queryId: string, endpoint: string): string {
  return `employees:${queryId}:${endpoint}:`;
}

export function reservationsOfRun({ queryId, runId }: EmployeesRun, endpoint: string): string {
  return `${reservationsOf(queryId, endpoint)}${runId}:`;
}

async function wasFree(reservation: string): Promise<boolean> {
  const call = await repositories.providerUsage.findById(reservation);
  return call?.costMicros === 0;
}

async function itemToAsk(reservations: string, item: string): Promise<string> {
  let turn = 1;
  let next = item;

  while (await wasFree(`${reservations}${next}`)) {
    turn += 1;
    next = `${item}:${String(turn)}`;
  }

  return next;
}

export function employeesTreg({ queryId, runId }: EmployeesRun): EmployeesTreg {
  let isMoneyLeft = true;
  let charge: Charge = "unknown";

  function refused(reason: string): ReadRefusedError {
    isMoneyLeft = false;
    return new ReadRefusedError(`${operation} ${reason}`);
  }

  return {
    request: async (request) => {
      const { endpoint, maxCostUsd } = request;
      const maxCostMicros = Math.round(maxCostUsd * COST_MICROS_PER_USD);
      const reservations = reservationsOfRun({ queryId, runId }, endpoint);
      const item = await itemToAsk(reservations, String(request.item));
      const reservation = `${reservations}${item}`;
      const treg = await settledTreg({
        attempt: { id: queryId, nextRunAt: new Date(runId) },
        calls: 1,
        maxCostMicros,
        reservation,
        reserve: async () =>
          isMoneyLeft &&
          (await reserveMonthlyForQuery({
            id: reservation,
            maxCostMicros,
            monthlyMaxMicros,
            operation,
            provider: "treg",
            queryId,
          })),
      });

      if (treg === null) {
        throw refused("reached its monthly ceiling");
      }

      try {
        return await treg.request({ ...request, item });
      } catch (err) {
        if (!isBalanceRefusal(err)) {
          throw err;
        }

        await reportEmptyBalance(err);
        throw refused("found an empty balance");
      } finally {
        charge = treg.charge();
      }
    },
    charge: () => charge,
  };
}

export function failedRead(err: unknown): VendorError {
  if (!(err instanceof VendorError)) {
    throw err;
  }

  return err;
}

export function isTooFew({ needed, read, tried }: ReadCount): boolean {
  return needed === "half" ? read * 2 < tried : read === 0;
}

export async function isLastTryOf({ queryId, runId }: EmployeesRun): Promise<boolean> {
  for (let turn = 1; turn < triesPerJob; turn += 1) {
    const key = `engine:competitor-employees-try:${String(turn)}:${queryId}:${runId}`;

    if (await claimOnce(key, time.ONE_DAY)) {
      return false;
    }
  }

  return true;
}

export async function settleFailures(reads: FailedReads): Promise<void> {
  const { failures, isLastTry, phase, queryId, runId, tried } = reads;
  const passing = failures.find(({ retryable }) => retryable);
  const retryKey = `engine:competitor-employees-retry:${phase}:${queryId}:${runId}`;

  if (failures.length === 0) {
    return;
  }

  if (isTooFew({ ...reads, read: tried - failures.length })) {
    throw passing ?? failures[0];
  }

  if (
    !isLastTry &&
    passing !== undefined &&
    (failures.some(failedForFree) || (await claimOnce(retryKey, time.ONE_DAY)))
  ) {
    throw passing;
  }

  for (const err of failures) {
    reportError(err, { extra: { phase, queryId } });
  }
}

export function listReads(run: EmployeesTry, phase: string): ListReads {
  const failures: VendorError[] = [];
  let tried = 0;

  return {
    read: async (list) => {
      tried += 1;

      try {
        return await unlessRefused(async () => noneIfOptedOut(list));
      } catch (err) {
        failures.push(failedRead(err));
        return [];
      }
    },
    settle: async () => settleFailures({ ...run, failures, needed: "any", phase, tried }),
  };
}
