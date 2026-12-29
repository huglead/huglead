import { repositories, type SignalQuery } from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { claimOnce, readClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { hasUsableKey } from "../missing-key.js";
import { reserveMonthlyForQuery } from "../monthly-cap.js";
import { removedAddressesOf, removePerson } from "../person.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { companyPageUrl } from "../profile/competitors.js";
import { ReadRefusedError, unlessRefused } from "../read-refused.js";
import { settledTreg } from "../reserved-treg.js";
import { COST_MICROS_PER_USD, type TregCaller } from "../vendors/treg.js";
import type { CollectTurn, PollResult } from "./adapter.js";
import {
  type ActiveEmployee,
  type Candidate,
  companyNameIn,
  type EmployerPage,
  hasMainJob,
  mostActive,
  toActiveEmployee,
  toCandidate,
} from "./employee-ranking.js";
import type { OwnPost } from "./linkedin-engager.js";
import { readEmployeePosts, searchActiveEmployees } from "./linkedin-treg.js";
import { isOptOut } from "./provider-switch.js";

type CompetitorSpec = Extract<SignalQuery["spec"], { type: "competitor" }>;
type EmployeesRead = Pick<PollResult, "cursor" | "isAside" | "isPartial" | "signals">;

export interface CompetitorQuery extends SignalQuery {
  spec: CompetitorSpec;
}

interface CandidatePosts {
  candidate: Candidate;
  posts: OwnPost[];
}

const { activeWithinMs, askEveryMs, candidates, listEveryMs, monthlyMaxMicros, operation } =
  engineConstants.competitorEmployees;

const MAX_EMPLOYEES: number = productLimits.competitors.MAX_EMPLOYEES;

function isListDue({ employeesListedAt, spec }: CompetitorQuery): boolean {
  const isOld =
    employeesListedAt === null || Date.now() - employeesListedAt.getTime() >= listEveryMs;

  return (
    isOld &&
    MAX_EMPLOYEES > 0 &&
    currentUnpaidRun() === undefined &&
    hasUsableKey("TREG_TOKEN") &&
    companyPageUrl(spec.linkedinUrl) !== null
  );
}

async function claimTurn(queryId: string, runId: string): Promise<boolean> {
  const key = `engine:competitor-employees:${queryId}`;
  return (await claimOnce(key, askEveryMs, runId)) || (await readClaim(key)) === runId;
}

/** The job that reads a competitor's employees, when it is due. A repeated poll asks for it again. */
export async function employeesTurn(query: CompetitorQuery): Promise<CollectTurn | undefined> {
  const externalRunId = query.nextRunAt.toISOString();

  return isListDue(query) && (await claimTurn(query.id, externalRunId))
    ? { delaySeconds: 0, externalRunId }
    : undefined;
}

function employeesTreg(queryId: string, runId: string): TregCaller {
  return {
    request: async (request) => {
      const { endpoint, item, maxCostUsd } = request;
      const maxCostMicros = Math.round(maxCostUsd * COST_MICROS_PER_USD);
      const reservation = `employees:${queryId}:${runId}:${endpoint}:${String(item)}`;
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

async function postsOf(treg: TregCaller, { searchUrl }: Candidate): Promise<OwnPost[]> {
  try {
    return await readEmployeePosts(treg, searchUrl);
  } catch (err) {
    if (!isOptOut(err)) {
      throw err;
    }

    await removePerson(searchUrl);
    return [];
  }
}

async function readEveryone(
  treg: TregCaller,
  people: readonly Candidate[],
  queryId: string,
): Promise<CandidatePosts[]> {
  const read: CandidatePosts[] = [];
  const failures: unknown[] = [];

  for (const candidate of people) {
    try {
      read.push({ candidate, posts: await postsOf(treg, candidate) });
    } catch (err) {
      if (err instanceof ReadRefusedError || isBalanceRefusal(err)) {
        throw err;
      }

      failures.push(err);
    }
  }

  if (read.length === 0 && failures.length > 0) {
    throw failures[0];
  }

  for (const err of failures) {
    reportError(err, { extra: { phase: "competitor_employee_posts", queryId } });
  }

  return read;
}

async function withoutRemoved(people: readonly ActiveEmployee[]): Promise<ActiveEmployee[]> {
  const addresses = people.map(({ employee: { memberUrl, profileUrl, searchUrl } }) =>
    [memberUrl, profileUrl, searchUrl].filter((url) => url !== null),
  );
  const removed = await removedAddressesOf(addresses);

  return people.filter(({ employee }) => !removed.has(employee.profileUrl));
}

async function chooseEmployees(
  { id: queryId, spec: { domain, linkedinUrl } }: CompetitorQuery,
  runId: string,
): Promise<void> {
  const listedAt = new Date();
  const since = new Date(listedAt.getTime() - activeWithinMs);
  const treg = employeesTreg(queryId, runId);
  const found = (await searchActiveEmployees(treg, linkedinUrl)).slice(0, candidates);
  const companyName = companyNameIn(found);
  const page: EmployerPage = { domain, linkedinUrl, name: companyName ?? domain };
  const staff = found.map((person) => toCandidate(person, companyName)).filter(hasMainJob);
  const removed = await removedAddressesOf(staff.map(({ searchUrl }) => [searchUrl]));
  const read = await readEveryone(
    treg,
    staff.filter(({ searchUrl }) => !removed.has(searchUrl)),
    queryId,
  );
  const active = read
    .map(({ candidate, posts }) => toActiveEmployee(candidate, posts, page, since))
    .filter((person) => person !== null);
  const kept = mostActive(await withoutRemoved(active), MAX_EMPLOYEES);

  await repositories.competitorEmployee.replaceList(queryId, kept);
  await repositories.signalQuery.setEmployeesListedAt(queryId, listedAt);
  console.log(
    JSON.stringify({
      message: "employees_listed",
      queryId,
      found: found.length,
      read: read.length,
      active: active.length,
      kept: kept.length,
    }),
  );
}

export async function collectEmployees(
  query: CompetitorQuery,
  runId: string,
): Promise<EmployeesRead | null> {
  if (!isListDue(query)) {
    return null;
  }

  await unlessRefused(async () => chooseEmployees(query, runId));

  return { cursor: query.cursor, isAside: true, isPartial: true, signals: [] };
}
