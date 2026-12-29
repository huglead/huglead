import { type CompetitorEmployeeData, repositories } from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { claimOnce, readClaim } from "../../lib/claims.js";
import { engineConstants } from "../constants.js";
import { hasUsableKey } from "../missing-key.js";
import { removedAddressesOf, removePerson } from "../person.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { companyPageUrl } from "../profile/competitors.js";
import { ReadRefusedError, unlessRefused } from "../read-refused.js";
import type { VendorError } from "../vendor-error.js";
import type { TregCaller } from "../vendors/treg.js";
import type { CollectTurn, PollResult } from "./adapter.js";
import {
  type CompetitorStaff,
  type EmployeesReading,
  readEmployeeEngagers,
} from "./employee-engagers.js";
import {
  companyNameIn,
  type EmployerPage,
  hasMainJob,
  mostActiveFirst,
  toActiveEmployee,
  toCandidate,
  toListedEmployee,
  worksElsewhere,
} from "./employee-ranking.js";
import {
  type CompetitorQuery,
  employeesTreg,
  failedRead,
  isTooFew,
  type NeededReads,
  reservationsOf,
  settleFailures,
} from "./employee-reads.js";
import type { OwnPost } from "./linkedin-engager.js";
import {
  PEOPLE_SEARCH_ENDPOINT,
  readEmployeePosts,
  searchActiveEmployees,
} from "./linkedin-treg.js";
import { isOptOut } from "./provider-switch.js";

type EmployeesRead = Omit<PollResult, "usage">;

interface Searchable {
  searchUrl: string;
}

interface PostsOf<T extends Searchable> {
  person: T;
  posts: OwnPost[];
}

const { activeWithinMs, askEveryMs, candidates, listAgainMs, listEveryMs, readEveryMs } =
  engineConstants.competitorEmployees;

const MAX_EMPLOYEES: number = productLimits.competitors.MAX_EMPLOYEES;

function isReadable({ spec }: CompetitorQuery): boolean {
  return (
    MAX_EMPLOYEES > 0 &&
    currentUnpaidRun() === undefined &&
    hasUsableKey("TREG_TOKEN") &&
    companyPageUrl(spec.linkedinUrl) !== null
  );
}

/** A search that may have been paid for without giving a list is not bought again for a week. */
async function hasBoughtSearch({ id: queryId }: CompetitorQuery, runId: string): Promise<boolean> {
  const idPrefix = reservationsOf(queryId, PEOPLE_SEARCH_ENDPOINT);

  return repositories.providerUsage.hasOtherCost({
    idPrefix,
    notIdPrefix: `${idPrefix}${runId}:`,
    queryId,
    since: new Date(Date.now() - listAgainMs),
  });
}

async function isListDue(query: CompetitorQuery, runId: string): Promise<boolean> {
  const listedAt = query.employeesListedAt?.getTime() ?? 0;

  return (
    isReadable(query) &&
    Date.now() - listedAt >= listEveryMs &&
    !(await hasBoughtSearch(query, runId))
  );
}

/** People chosen by this run are read in it as well, also when the job has to be repeated. */
function isReadDue(query: CompetitorQuery): boolean {
  const { employeesListedAt: listedAt, employeesReadAt, lastRunAt } = query;
  const readAt = employeesReadAt?.getTime() ?? 0;

  if (listedAt === null || !isReadable(query)) {
    return false;
  }

  return (
    Date.now() - readAt >= readEveryMs ||
    (listedAt.getTime() === lastRunAt?.getTime() && readAt < listedAt.getTime())
  );
}

async function claimTurn(queryId: string, runId: string): Promise<boolean> {
  const key = `engine:competitor-employees:${queryId}`;
  return (await claimOnce(key, askEveryMs, runId)) || (await readClaim(key)) === runId;
}

/** The job that reads a competitor's employees, when it is due. A repeated poll asks for it again. */
export async function employeesTurn(query: CompetitorQuery): Promise<CollectTurn | undefined> {
  const externalRunId = query.nextRunAt.toISOString();
  const isDue = isReadDue(query) || (await isListDue(query, externalRunId));

  return isDue && (await claimTurn(query.id, externalRunId))
    ? { delaySeconds: 0, externalRunId }
    : undefined;
}

async function postsOf(treg: TregCaller, { searchUrl }: Searchable): Promise<OwnPost[]> {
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

async function readEveryone<T extends Searchable>(
  people: readonly T[],
  { query, runId, treg }: EmployeesReading,
  needed: NeededReads,
): Promise<Array<PostsOf<T>>> {
  const read: Array<PostsOf<T>> = [];
  const failures: VendorError[] = [];
  let refusal: ReadRefusedError | null = null;

  for (const person of people) {
    try {
      read.push({ person, posts: await postsOf(treg, person) });
    } catch (err) {
      if (err instanceof ReadRefusedError) {
        refusal = err;
      } else {
        failures.push(failedRead(err));
      }
    }
  }

  const tried = people.length;
  await settleFailures({
    failures,
    needed,
    phase: "competitor_employee_posts",
    queryId: query.id,
    runId,
    tried,
  });

  if (refusal !== null && isTooFew({ needed, read: read.length, tried })) {
    throw refusal;
  }

  return read;
}

async function withoutRemoved<T>(
  people: readonly T[],
  employeeOf: (person: T) => CompetitorEmployeeData,
): Promise<T[]> {
  const addresses = people
    .map(employeeOf)
    .map(({ memberUrl, profileUrl, searchUrl }) =>
      [memberUrl, profileUrl, searchUrl].filter((url) => url !== null),
    );
  const removed = await removedAddressesOf(addresses);

  return people.filter((person) => !removed.has(employeeOf(person).profileUrl));
}

/** Keeps the most active of the people who work there now, and returns them with their posts. */
async function chooseEmployees(reading: EmployeesReading): Promise<CompetitorStaff> {
  const { asOf, query, treg } = reading;
  const { employerName, id: queryId, spec } = query;
  const { domain, linkedinUrl } = spec;
  const since = new Date(asOf.getTime() - activeWithinMs);
  const found = (await searchActiveEmployees(treg, linkedinUrl)).slice(0, candidates);
  const companyName = companyNameIn(found, { domain, linkedinUrl });
  const page: EmployerPage = { domain, linkedinUrl, name: companyName ?? domain };
  const staff = found.map((person) => toCandidate(person, companyName)).filter(hasMainJob);
  const removed = await removedAddressesOf(staff.map(({ searchUrl }) => [searchUrl]));
  const read = await readEveryone(
    staff.filter(({ searchUrl }) => !removed.has(searchUrl)),
    reading,
    "half",
  );
  const active = read
    .map(({ person, posts }) => toActiveEmployee(person, posts, page, since))
    .filter((person) => person !== null);
  const present = await withoutRemoved(active, ({ employee }) => employee);
  const kept = mostActiveFirst(present).slice(0, MAX_EMPLOYEES);

  await repositories.competitorEmployee.replaceList(
    queryId,
    kept.map(({ employee }) => employee),
  );
  await repositories.signalQuery.setEmployeesListed(queryId, {
    employeesListedAt: asOf,
    employerName: companyName,
  });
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

  return { employer: companyName ?? employerName ?? domain, people: kept };
}

/** Reads the people chosen before, and takes those off the list who work elsewhere by now. */
async function readListed(reading: EmployeesReading): Promise<CompetitorStaff> {
  const { asOf, query } = reading;
  const { employerName, id: queryId, spec } = query;
  const { domain, linkedinUrl } = spec;
  const page: EmployerPage = { domain, linkedinUrl, name: employerName ?? domain };
  const since = new Date(asOf.getTime() - activeWithinMs);
  const listed = await repositories.competitorEmployee.listByQuery(queryId);
  const known = await withoutRemoved(listed, (employee) => employee);
  const read = await readEveryone(known, reading, "any");
  const people = mostActiveFirst(
    read.map(({ person, posts }) => toListedEmployee(person, posts, since)),
  );
  const { gone = [], present = [] } = Object.groupBy(people, (person) =>
    worksElsewhere(person, page) ? "gone" : "present",
  );

  await repositories.competitorEmployee.deleteFromList(
    queryId,
    gone.map(({ employee }) => employee.profileUrl),
  );

  return { employer: page.name, people: present };
}

export async function collectEmployees(
  query: CompetitorQuery,
  runId: string,
): Promise<EmployeesRead | null> {
  const isChoosing = await isListDue(query, runId);

  if (!isChoosing && !isReadDue(query)) {
    return null;
  }

  const reading: EmployeesReading = {
    asOf: query.lastRunAt ?? query.createdAt,
    query,
    runId,
    treg: employeesTreg({ queryId: query.id, runId }),
  };
  const staff = await unlessRefused(async () =>
    isChoosing ? chooseEmployees(reading) : readListed(reading),
  );
  const read =
    staff === null
      ? { signals: [] }
      : { ...(await readEmployeeEngagers(staff, reading)), employeesReadAt: reading.asOf };

  return { ...read, cursor: query.cursor, isAside: true, isPartial: true };
}
