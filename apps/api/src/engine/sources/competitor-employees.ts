import { type CompetitorEmployeeData, repositories } from "@huglead/db";
import { productLimits } from "@huglead/shared/constants";
import { claimOnce, readClaim } from "../../lib/claims.js";
import { campaignIdsOf } from "../campaign-product.js";
import { engineConstants } from "../constants.js";
import { hasUsableKey } from "../missing-key.js";
import { removedAddressesOf, removePerson } from "../person.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { companyPageUrl } from "../profile/competitors.js";
import { ReadRefusedError, unlessRefused } from "../read-refused.js";
import { reportFailure } from "../report-failure.js";
import { REPEATED_WITHIN_MS } from "../reserved-treg.js";
import { hideRuledOutLeads } from "../targeting/hidden-leads.js";
import type { VendorError } from "../vendor-error.js";
import type { TregCaller } from "../vendors/treg.js";
import type { CollectTurn, PollResult } from "./adapter.js";
import { countsOf } from "./due-posts.js";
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
  verdictOn,
  worksElsewhere,
} from "./employee-ranking.js";
import {
  type CompetitorQuery,
  employeesTreg,
  failedRead,
  isLastTryOf,
  isTooFew,
  type NeededReads,
  reservationsOf,
  reservationsOfRun,
  settleFailures,
} from "./employee-reads.js";
import { searchEmployees } from "./employee-search.js";
import type { OwnPost } from "./linkedin-engager.js";
import { PEOPLE_SEARCH_ENDPOINT, readEmployeePosts } from "./linkedin-treg.js";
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

async function isListDue(query: CompetitorQuery, runId: string): Promise<boolean> {
  const { employeesListedAt, id: queryId } = query;
  const now = Date.now();
  const listedAt = employeesListedAt?.getTime() ?? 0;
  const age = now - listedAt;

  if (!isReadable(query) || age < readEveryMs) {
    return false;
  }

  const ownSearches = reservationsOfRun({ queryId, runId }, PEOPLE_SEARCH_ENDPOINT);
  const bought = await repositories.providerUsage.listPaid({
    idPrefix: reservationsOf(queryId, PEOPLE_SEARCH_ENDPOINT),
    queryId,
    since: new Date(now - listEveryMs),
  });

  return !bought.some(({ createdAt, id }) => {
    const boughtAt = createdAt.getTime();
    const sinceListed = boughtAt - listedAt;
    const isForThisList = sinceListed > -askEveryMs && sinceListed < readEveryMs;
    const isRepeatable = id.startsWith(ownSearches) && now - boughtAt < REPEATED_WITHIN_MS;

    return isForThisList ? age < listEveryMs : now - boughtAt < listAgainMs && !isRepeatable;
  });
}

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
  { isLastTry, query, runId, treg }: EmployeesReading,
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
    isLastTry,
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

async function hideLeadsOfCompetitor(queryId: string): Promise<void> {
  await reportFailure(
    "competitor_employee_leads",
    async () => {
      for (const campaign of await repositories.campaign.listPayingFollowers(queryId)) {
        await hideRuledOutLeads(campaignIdsOf(campaign));
      }
    },
    { queryId },
  );
}

async function chooseEmployees(reading: EmployeesReading): Promise<CompetitorStaff> {
  const { asOf, query } = reading;
  const { employerName, id: queryId, spec } = query;
  const { domain, linkedinUrl } = spec;
  const since = new Date(asOf.getTime() - activeWithinMs);
  const answer = await searchEmployees(reading);

  if (answer === null) {
    await repositories.signalQuery.setEmployeesListed(queryId, {
      employeesListedAt: asOf,
      employerName,
    });
    return readListed(reading);
  }

  const found = answer.slice(0, candidates);
  const companyName = companyNameIn(found, { domain, linkedinUrl });
  const page: EmployerPage = { domain, linkedinUrl, name: companyName ?? domain };
  const staff = found.map((person) => toCandidate(person, companyName)).filter(hasMainJob);
  const removed = await removedAddressesOf(staff.map(({ searchUrl }) => [searchUrl]));
  const readable = staff.filter(({ searchUrl }) => !removed.has(searchUrl));
  const read = await readEveryone(readable, reading, "half");
  const judged = read.map(({ person, posts }) => toActiveEmployee(person, posts, since));
  const { active: working = [], ...inactive } = Object.fromEntries(
    Map.groupBy(judged, (person) => verdictOn(person, page)),
  );
  const active = working.filter((person) => person !== null);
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

  if (companyName !== null && companyName !== employerName) {
    await hideLeadsOfCompetitor(queryId);
  }

  console.log(
    JSON.stringify({
      message: "employees_listed",
      queryId,
      found: found.length,
      read: read.length,
      active: active.length,
      kept: kept.length,
      dropped: {
        side_job: found.length - staff.length,
        removed: staff.length - readable.length + active.length - present.length,
        unread: readable.length - read.length,
        no_own_posts: 0,
        no_recent_posts: 0,
        works_elsewhere: 0,
        ...countsOf(inactive),
        over_limit: present.length - kept.length,
      },
    }),
  );

  return { employer: companyName ?? employerName ?? domain, people: kept };
}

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
    isLastTry: await isLastTryOf({ queryId: query.id, runId }),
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
