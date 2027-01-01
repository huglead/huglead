import { prisma, repositories, type SignalQuery } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import assert from "node:assert/strict";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteOldSignals, finishRemovals } from "../../src/engine/cleanup.js";
import type { EngineMessage } from "../../src/engine/messages.js";
import { findStoredPerson } from "../../src/engine/person-lookup.js";
import { profileHash, removePerson } from "../../src/engine/person.js";
import { signalSources } from "../../src/engine/sources/registry.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { env } from "../../src/env.js";
import { changeProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import {
  FakeEmployees,
  memberAddress,
  publicAddress,
  searchAddress,
} from "../helpers/competitor-employees.js";
import { captureConsoleLines, loggedLines } from "../helpers/console-lines.js";
import { outcomes } from "../helpers/engine-batch.js";
import { seedLead, storedLead } from "../helpers/engine-leads.js";
import { poll, RETRIED, subscribeTo } from "../helpers/engine-poll.js";
import {
  deliverQueryJobs,
  resetEngine,
  seedReadySubscriber,
  storedQuery,
} from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeAddress } from "../helpers/fetch-routes.js";
import { queueIsFull, tregPage } from "../helpers/linkedin-answers.js";
import { previewTimes, seedUnpaid } from "../helpers/preview.js";

const { mockReportError } = vi.hoisted(() => ({ mockReportError: vi.fn() }));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: vi.fn(),
}));

const NOW = new Date("2026-12-24T12:00:00.000Z");
const PAGE_URL = "https://linkedin.com/company/orbit-example";
const OPERATION = "competitor_employees.read";
const SEARCH = "harvestapi.linkedin.leads.search";
const SEARCH_MICROS = 100_000;
const PAGE_MICROS = 4_000;
const COMPETITOR = {
  type: "competitor",
  domain: "orbit.example",
  linkedinUrl: PAGE_URL,
} as const;

let companyReads: string[];

function outage(): Response {
  return Response.json(
    {},
    { status: httpStatus.BAD_GATEWAY, headers: { "X-Treg-Cost-Micro": "0" } },
  );
}

function freeEmpty(): Response {
  return Response.json(
    {},
    { headers: { "X-Treg-Cost-Micro": "0", "X-Treg-Result-State": "empty" } },
  );
}

function tooMany(): Response {
  return Response.json({}, { status: httpStatus.TOO_MANY_REQUESTS });
}

async function moveTo(query: SignalQuery, days: number): Promise<void> {
  const now = new Date(NOW.getTime() + days * time.ONE_DAY);
  vi.setSystemTime(now);
  await prisma.signalQuery.update({ where: { id: query.id }, data: { nextRunAt: now } });
}

function waitingJobs(): string[] {
  return sentJobs.map(({ type }) => type);
}

async function collect() {
  outcomes.clear();
  await deliverQueryJobs(signalSources);
  return [...outcomes.values()];
}

async function askForEmployees(query: SignalQuery): Promise<EngineMessage> {
  await expect(poll(query)).resolves.toBe("acknowledged");
  const [job] = sentJobs;
  assert.equal(job?.type, "query.collect");
  return job;
}

async function deliver(...jobs: EngineMessage[]) {
  sentJobs.length = 0;
  sentJobs.push(...jobs);
  return collect();
}

async function pollAndCollect(query: SignalQuery) {
  await expect(poll(query)).resolves.toBe("acknowledged");
  return collect();
}

async function listed(query: SignalQuery): Promise<string[]> {
  const rows = await prisma.competitorEmployee.findMany({ where: { queryId: query.id } });
  return rows
    .map(({ profileUrl }) => profileUrl.replace("https://linkedin.com/in/", ""))
    .toSorted();
}

async function spent(query: SignalQuery): Promise<number> {
  const rows = await prisma.providerUsage.findMany({
    where: { operation: OPERATION, queryId: query.id },
  });
  return rows.reduce((total, { costMicros }) => total + costMicros, 0);
}

function keysOf(requests: readonly Request[]): Set<string | null> {
  return new Set(requests.map(({ headers }) => headers.get("idempotency-key")));
}

async function isOnRemovedList(url: string): Promise<boolean> {
  const hash = profileHash(url);
  return (await repositories.removedPerson.findExisting([hash])).has(hash);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  mockReportError.mockClear();
  env.TREG_TOKEN = "treg-test-token";
  env.APIFY_TOKEN = undefined;
  await resetEngine();
  installFetchRoutes();
  companyReads = [];
  routeAddress("https://treg.to/call/harvestapi.linkedin.company.posts", async ({ url }) => {
    companyReads.push(url);
    return tregPage([]);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("choosing a competitor's most active employees on D1 (integration)", () => {
  it("keeps the ten with the most own posts, for a search watched before, in a job beside it", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const before = { cursor: null, runCount: 4, runsSinceLead: 3, lastLeadAt: NOW };
    await prisma.signalQuery.update({ where: { id: query.id }, data: before });
    const poster = (count: number) => ({ slug: `p${String(count)}`, ownPosts: count });
    const employees = new FakeEmployees([
      ...[3, 9, 1, 12, 5, 7, 11, 4, 10, 6, 8].map(poster),
      { slug: "intern", ownPosts: 20, title: "Intern" },
      { slug: "ties-earlier", ownPosts: 3, hoursAgo: 48 },
      { slug: "reposts-only", ownPosts: 0, reposts: 40 },
      { slug: "gone-elsewhere", ownPosts: 40, headline: "VP Sales at Globex" },
      { slug: "adviser", ownPosts: 40, title: "Advisor" },
      ...Array.from({ length: 9 }, (_, index) => ({ slug: `quiet-${String(index)}`, ownPosts: 0 })),
      { slug: "beyond-the-page", ownPosts: 40 },
    ]);

    await expect(poll(query)).resolves.toBe("acknowledged");
    expect(companyReads).toHaveLength(1);
    expect(employees.searches).toHaveLength(0);
    expect(sentJobs).toEqual([
      { type: "query.collect", queryId: query.id, externalRunId: expect.any(String) },
    ]);
    const polled = await storedQuery(query);
    expect(polled).toMatchObject({ lastRunAt: NOW, runCount: 5, runsSinceLead: 4 });

    vi.setSystemTime(NOW.getTime() + time.ONE_MINUTE);
    const lines = await captureConsoleLines(async () => {
      await expect(collect()).resolves.toEqual(["acknowledged"]);
    });

    const kept = ["intern", ...[12, 11, 10, 9, 8, 7, 6, 5, 4].map((count) => `p${String(count)}`)];
    await expect(listed(query)).resolves.toEqual(kept.toSorted());
    await expect(
      prisma.competitorEmployee.findFirstOrThrow({ where: { name: "intern Example" } }),
    ).resolves.toMatchObject({
      memberUrl: memberAddress("intern"),
      profileUrl: publicAddress("intern"),
      role: "Intern",
      searchUrl: searchAddress("intern"),
    });
    expect(loggedLines(lines, "employees_listed")).toEqual([
      {
        message: "employees_listed",
        queryId: query.id,
        found: 25,
        read: 24,
        active: 13,
        kept: 10,
        dropped: {
          side_job: 1,
          removed: 0,
          unread: 0,
          no_own_posts: 10,
          no_recent_posts: 0,
          works_elsewhere: 1,
          over_limit: 3,
        },
      },
    ]);

    const [search] = employees.searches;
    expect(Object.fromEntries(new URL(search?.url ?? "").searchParams)).toEqual({
      currentCompanies: "https://www.linkedin.com/company/orbit-example",
      page: "1",
      postedOnLinkedin: "true",
    });
    expect(employees.searches).toHaveLength(1);
    expect(employees.read()).toHaveLength(24);
    expect(keysOf(employees.pages).size).toBe(24);
    await expect(spent(query)).resolves.toBe(100_000 + 4_000 * employees.pages.length);

    await expect(storedQuery(query)).resolves.toMatchObject({
      cursor: polled.cursor,
      employeesListedAt: NOW,
      employeesReadAt: NOW,
      employerName: "Orbit",
      intervalMinutes: polled.intervalMinutes,
      lastRunAt: NOW,
      nextRunAt: polled.nextRunAt,
      runCount: 5,
      runsSinceLead: 4,
      signalCount: 0,
    });
    await expect(prisma.providerUsage.findMany()).resolves.not.toContainEqual(
      expect.objectContaining({ id: expect.stringContaining("linkedin.com") }),
    );
  });

  it("keeps four of a company where four people post, and asks again after 30 days", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees(["ada", "bo", "cy", "dee"].map((slug) => ({ slug })));

    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    await expect(listed(query)).resolves.toEqual(["ada", "bo", "cy", "dee"]);
    const stays = await prisma.competitorEmployee.findFirstOrThrow({
      where: { profileUrl: publicAddress("ada") },
    });

    for (const days of [1, 15, 29]) {
      await moveTo(query, days);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(1);
    employees.people = [{ slug: "ada", title: "VP Sales" }, { slug: "eve" }];
    await moveTo(query, 30);
    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);

    expect(employees.searches).toHaveLength(2);
    await expect(listed(query)).resolves.toEqual(["ada", "eve"]);
    await expect(
      prisma.competitorEmployee.findUniqueOrThrow({ where: { id: stays.id } }),
    ).resolves.toMatchObject({ profileUrl: publicAddress("ada"), role: "VP Sales" });
    expect(companyReads).toHaveLength(5);
  });

  it("searches a company where nobody posts again after 30 days, not before", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees();

    await pollAndCollect(query);

    for (const days of [3, 8, 29]) {
      await moveTo(query, days);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(1);
    await expect(spent(query)).resolves.toBe(SEARCH_MICROS);

    await moveTo(query, 30);
    await pollAndCollect(query);
    expect(employees.searches).toHaveLength(2);
    expect(employees.pages).toHaveLength(0);
    await expect(prisma.competitorEmployee.count()).resolves.toBe(0);
  });
});

describe("leads who work for a competitor whose LinkedIn name is learned, on D1 (integration)", () => {
  async function seedLeads() {
    const product = await changeProduct((await seedReadySubscriber("tern")).id, {
      competitors: [
        { domain: null, linkedinUrl: PAGE_URL, logoUrl: null, name: "Globex", xHandle: null },
      ],
    });
    const { query } = await subscribeProduct({
      kind: "engaging",
      product,
      source: "linkedin",
      spec: COMPETITOR,
    });
    sentJobs.length = 0;
    const atOrbit = { signal: { companyName: "Orbit" } };
    const leads = [
      await seedLead(product, { ...atOrbit, lead: { status: "new" } }),
      await seedLead(product, { ...atOrbit, lead: { status: "ready" } }),
      await seedLead(product, { ...atOrbit, lead: { approachedAt: NOW, status: "ready" } }),
      await seedLead(product, { ...atOrbit, lead: { status: "contacted" } }),
      await seedLead(product, { signal: { companyName: "Fern" }, lead: { status: "ready" } }),
    ];
    const statuses = async () =>
      (await Promise.all(leads.map(async ({ id }) => storedLead(id)))).map(({ status }) => status);

    return { query, statuses };
  }

  it("are hidden, except those already contacted", async () => {
    const { query, statuses } = await seedLeads();
    new FakeEmployees([{ slug: "ada" }]);

    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);

    await expect(statuses()).resolves.toEqual(["hidden", "hidden", "ready", "contacted", "ready"]);
  });

  it("stay when they can't be checked, which is reported and keeps the paid list", async () => {
    const { query, statuses } = await seedLeads();
    const employees = new FakeEmployees([{ slug: "ada" }]);
    const err = new Error("D1 is down");
    vi.spyOn(repositories.lead, "listNextByStatus").mockRejectedValueOnce(err);

    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);

    await expect(statuses()).resolves.toEqual(["new", "ready", "ready", "contacted", "ready"]);
    await expect(listed(query)).resolves.toEqual(["ada"]);
    expect(employees.searches).toHaveLength(1);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(err, {
      extra: { phase: "competitor_employee_leads", queryId: query.id },
    });
  });
});

describe("searching again when a search was not answered on D1 (integration)", () => {
  const message = "employee_search_empty";

  it("asks under a new key while the queue is full, and pays for one list", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }, { slug: "bo" }]);
    employees.onSearch = queueIsFull;
    const job = await askForEmployees(query);

    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesListedAt: null });
    await expect(spent(query)).resolves.toBe(0);

    employees.onSearch = null;
    vi.spyOn(repositories.signalQuery, "setEmployeesListed").mockRejectedValueOnce(
      new Error("D1 is down"),
    );
    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);

    const keys = employees.searches.map(({ headers }) => headers.get("idempotency-key"));
    expect(new Set(keys).size).toBe(3);
    expect(keys[3]).toBe(keys[2]);
    await expect(listed(query)).resolves.toEqual(["ada", "bo"]);
    await expect(spent(query)).resolves.toBe(SEARCH_MICROS + 2 * PAGE_MICROS);
  });

  it("keeps its key when the last try may have been paid for", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    employees.onSearch = () => Response.json({}, { status: httpStatus.GATEWAY_TIMEOUT });
    const job = await askForEmployees(query);

    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    employees.onSearch = null;
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);

    expect(employees.searches).toHaveLength(2);
    expect(keysOf(employees.searches).size).toBe(1);
  });

  it("asks an empty answer that was free once more, in the same job", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    employees.onSearch = () => {
      employees.onSearch = null;
      return freeEmpty();
    };

    const lines = await captureConsoleLines(async () => {
      await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    });

    expect(keysOf(employees.searches).size).toBe(2);
    await expect(listed(query)).resolves.toEqual(["ada"]);
    expect(loggedLines(lines, message)).toEqual([
      { message, queryId: query.id, isAskedAgain: true, outcome: "people" },
    ]);
  });

  it("keeps the old list when it stays empty for free, and searches again every 3 days", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    await pollAndCollect(query);
    employees.onSearch = freeEmpty;
    const searchesOn = async (day: number) => {
      const { length } = employees.searches;
      await moveTo(query, day);
      await pollAndCollect(query);
      return employees.searches.length - length;
    };

    const lines = await captureConsoleLines(async () => {
      await expect(searchesOn(30)).resolves.toBe(2);
    });
    expect(loggedLines(lines, message)).toEqual([
      { message, queryId: query.id, isAskedAgain: true, outcome: "unanswered" },
    ]);
    expect(loggedLines(lines, "employees_listed")).toEqual([]);
    await expect(listed(query)).resolves.toEqual(["ada"]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employerName: "Orbit" });
    await expect(searchesOn(31)).resolves.toBe(0);
    await expect(searchesOn(32)).resolves.toBe(0);
    await expect(searchesOn(33)).resolves.toBe(2);

    employees.onSearch = null;
    employees.people = [{ slug: "eve" }];
    await expect(searchesOn(36)).resolves.toBe(1);
    await expect(listed(query)).resolves.toEqual(["eve"]);

    for (const day of [39, 45, 65]) {
      await expect(searchesOn(day)).resolves.toBe(0);
    }

    await expect(searchesOn(66)).resolves.toBe(1);
  });

  it("keeps the old list when an empty answer follows a try that may have been paid for", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    await pollAndCollect(query);
    employees.searches.length = 0;
    await moveTo(query, 30);
    const job = await askForEmployees(query);
    employees.onSearch = () => Response.json({}, { status: httpStatus.GATEWAY_TIMEOUT });
    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    employees.onSearch = freeEmpty;

    const lines = await captureConsoleLines(async () => {
      await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    });

    expect(loggedLines(lines, message)).toEqual([
      { message, queryId: query.id, isAskedAgain: false, outcome: "unanswered" },
    ]);
    expect(keysOf(employees.searches).size).toBe(1);
    await expect(listed(query)).resolves.toEqual(["ada"]);
    employees.searches.length = 0;

    for (const days of [33, 37, 59]) {
      await moveTo(query, days);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(0);
    await moveTo(query, 60);
    await pollAndCollect(query);
    expect(employees.searches).not.toHaveLength(0);
  });

  it("keeps a search it paid for when the queue is full while people are read", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const slugs = ["ada", "bo", "cy", "dee"];
    const employees = new FakeEmployees(slugs.map((slug) => ({ slug })));
    employees.onPage = (slug) => (slug === "ada" ? null : queueIsFull());
    const job = await askForEmployees(query);

    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    employees.onPage = null;
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);

    await expect(listed(query)).resolves.toEqual(slugs);
    expect(keysOf(employees.searches).size).toBe(1);
    await expect(spent(query)).resolves.toBe(SEARCH_MICROS + 4 * PAGE_MICROS);
  });

  it("waits a week, not a month, when a list bought after an unanswered one can't be read", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    employees.onSearch = freeEmpty;
    await pollAndCollect(query);
    employees.onSearch = null;
    employees.onPage = tooMany;
    await moveTo(query, 3);
    await expect(pollAndCollect(query)).resolves.toEqual([RETRIED]);
    await expect(spent(query)).resolves.toBe(SEARCH_MICROS);
    employees.onPage = null;
    employees.searches.length = 0;

    for (const days of [4, 7, 9]) {
      await moveTo(query, days);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(0);
    await moveTo(query, 10);
    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    expect(employees.searches).toHaveLength(1);
    await expect(listed(query)).resolves.toEqual(["ada"]);
  });

  it("searches again 3 days after a full queue was stored as an empty list", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    await prisma.providerUsage.create({
      data: {
        id: `employees:${query.id}:${SEARCH}:${NOW.toISOString()}:1`,
        costMicros: 0,
        createdAt: new Date(NOW.getTime() + time.ONE_MINUTE),
        operation: OPERATION,
        provider: "treg",
        queryId: query.id,
        units: 1,
      },
    });
    await prisma.signalQuery.update({
      where: { id: query.id },
      data: { employeesListedAt: NOW, employeesReadAt: NOW, lastRunAt: NOW },
    });
    const employees = new FakeEmployees([{ slug: "ada" }]);
    const secondsEarly = (5 * time.ONE_SECOND) / time.ONE_DAY;

    for (const days of [1, 2]) {
      await moveTo(query, days - secondsEarly);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(0);
    await moveTo(query, 3 - secondsEarly);
    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    expect(employees.searches).toHaveLength(1);
    await expect(listed(query)).resolves.toEqual(["ada"]);
  });
});

describe("asking for a competitor's employees on D1 (integration)", () => {
  it("asks at most once in 20 hours while the job keeps failing, and keeps the old list", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    await pollAndCollect(query);
    employees.onSearch = outage;

    const answers = [];

    for (const days of [30, 30.25, 30.5, 30.75, 31]) {
      await moveTo(query, days);
      answers.push(await pollAndCollect(query));
    }

    expect(answers).toEqual([[RETRIED], [], [], [], [RETRIED]]);
    await expect(listed(query)).resolves.toEqual(["ada"]);
    expect(companyReads).toHaveLength(6);
  });

  it.each([
    [
      "one that may have been paid for",
      () => Response.json({}, { status: httpStatus.GATEWAY_TIMEOUT }),
    ],
    ["one that was paid for, when nobody could be read then", null],
  ])("buys no other search for a week after %s", async (_, onSearch) => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    await pollAndCollect(query);
    await prisma.providerUsage.deleteMany();
    employees.searches.length = 0;
    employees.onSearch = onSearch;
    employees.onPage = tooMany;

    await moveTo(query, 30);
    await expect(pollAndCollect(query)).resolves.toEqual([RETRIED]);
    await expect(spent(query)).resolves.toBe(100_000);

    for (const days of [31, 33, 36]) {
      await moveTo(query, days);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(1);
    await expect(listed(query)).resolves.toEqual(["ada"]);

    employees.onSearch = null;
    employees.onPage = null;
    await moveTo(query, 37);
    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    expect(employees.searches).toHaveLength(2);
  });

  it("asks again when the poll that asked is repeated", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    new FakeEmployees([{ slug: "ada" }]);
    vi.spyOn(repositories.signalQuery, "completeRun").mockRejectedValueOnce(
      new Error("D1 is down"),
    );

    await expect(poll(query)).resolves.toEqual(RETRIED);
    expect(waitingJobs()).toEqual([]);

    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    await expect(listed(query)).resolves.toEqual(["ada"]);
  });

  it("pays nothing twice when the job fails at its last step and is repeated", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }, { slug: "bo" }]);
    const job = await askForEmployees(query);
    vi.spyOn(repositories.signalQuery, "setEmployeesListed").mockRejectedValueOnce(
      new Error("D1 is down"),
    );

    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesListedAt: null });
    const keys = keysOf([...employees.searches, ...employees.pages]);

    await expect(deliver(job, job)).resolves.toEqual(["acknowledged", "acknowledged"]);
    expect(keysOf([...employees.searches, ...employees.pages])).toEqual(keys);
    expect(keys.size).toBe(3);
    await expect(prisma.providerUsage.count({ where: { operation: OPERATION } })).resolves.toBe(3);
    await expect(listed(query)).resolves.toEqual(["ada", "bo"]);

    const { length } = employees.searches;
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    expect(employees.searches).toHaveLength(length);
  });

  it("keeps the price of a search on the books while a copy of the job still waits for it", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    const job = await askForEmployees(query);
    const { providerUsage } = repositories;
    const reserve = providerUsage.reserveQueryCost.bind(providerUsage);
    const bothFoundNothing = Promise.withResolvers<null>();
    let reserved = 0;
    vi.spyOn(providerUsage, "reserveQueryCost").mockImplementation(async (cost) => {
      reserved += 1;

      if (reserved === 2) {
        bothFoundNothing.resolve(null);
      }

      await bothFoundNothing.promise;
      return reserve(cost);
    });
    const seen: number[] = [];
    employees.onSearch = async () => {
      await vi.waitFor(() => {
        expect(outcomes.size).toBe(1);
      });
      seen.push(await spent(query));
      return employees.searchAnswer();
    };

    await expect(deliver(job, job)).resolves.toEqual(expect.arrayContaining([RETRIED]));

    expect(seen).toEqual([SEARCH_MICROS]);
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    expect(keysOf(employees.searches).size).toBe(1);
    await expect(listed(query)).resolves.toEqual(["ada"]);
  });

  it("keeps a list for 30 days when its job ran almost a day after the poll", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    const job = await askForEmployees(query);
    vi.setSystemTime(NOW.getTime() + 22 * time.ONE_HOUR);
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesListedAt: NOW });

    for (const days of [3, 8, 29]) {
      await moveTo(query, days);
      await pollAndCollect(query);
    }

    expect(employees.searches).toHaveLength(1);
    await moveTo(query, 30);
    await pollAndCollect(query);
    expect(employees.searches).toHaveLength(2);
  });

  it.each([
    ["stored its list", null, 1],
    ["never stored one", tooMany, 0],
  ])("buys nothing when a job that %s is delivered again days later", async (_, onPage, count) => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    employees.onPage = onPage;
    const job = await askForEmployees(query);
    await deliver(job);
    employees.onPage = null;
    employees.searches.length = 0;

    for (const days of [2, 3, 6]) {
      vi.setSystemTime(NOW.getTime() + days * time.ONE_DAY);
      await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    }

    expect(employees.searches).toHaveLength(0);
    await expect(listed(query)).resolves.toHaveLength(count);
  });

  it("reads nothing for an unpaid run, and starts once the plan is paid", async () => {
    const product = await seedUnpaid({ previewEndsAt: previewTimes.searching() });
    const { query } = await subscribeProduct({
      kind: "engaging",
      product,
      source: "linkedin",
      spec: COMPETITOR,
    });
    sentJobs.length = 0;
    const employees = new FakeEmployees([{ slug: "ada" }]);

    await expect(pollAndCollect(query)).resolves.toEqual([]);
    expect(companyReads).toHaveLength(1);

    sentJobs.push({ type: "query.collect", queryId: query.id, externalRunId: NOW.toISOString() });
    await expect(collect()).resolves.toEqual(["acknowledged"]);
    expect(employees.searches).toHaveLength(0);
    await expect(prisma.providerUsage.count({ where: { operation: OPERATION } })).resolves.toBe(0);
  });

  it("reads nothing without a treg token, and only the company page with an unusable one", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }]);
    env.APIFY_TOKEN = "apify-test-token";
    await repositories.providerHealth.suspend({
      now: NOW,
      provider: "treg",
      until: new Date(NOW.getTime() + time.ONE_HOUR),
    });
    const backup = answerFetch(
      "https://api.apify.com/v2/actors/harvestapi~linkedin-company-posts/run-sync-get-dataset-items?timeout=90&maxTotalChargeUsd=0.05",
      () => Response.json([], { status: httpStatus.CREATED }),
    );

    env.TREG_TOKEN = undefined;
    await expect(pollAndCollect(query)).resolves.toEqual([]);
    expect(backup).toHaveLength(0);

    env.TREG_TOKEN = "treg\ntoken";
    await expect(pollAndCollect(query)).resolves.toEqual([]);
    expect(backup).toHaveLength(1);
    expect(employees.searches).toHaveLength(0);
  });
});

describe("the monthly ceiling of a competitor's employees on D1 (integration)", () => {
  async function spend(query: SignalQuery, costMicros: number): Promise<void> {
    await repositories.providerUsage.create({
      costMicros,
      createdAt: new Date(Date.now() - time.ONE_DAY),
      operation: OPERATION,
      provider: "treg",
      queryId: query.id,
      units: 1,
    });
  }

  it.each([
    ["the search", 1_150_001, 0, 0],
    ["the third person", 1_141_000, 1, 2],
  ])(
    "stops before %s would pass it, and keeps the old list",
    async (_, costMicros, searches, pages) => {
      const query = await subscribeTo("linkedin", COMPETITOR);
      const employees = new FakeEmployees([{ slug: "ada" }]);
      await pollAndCollect(query);
      await prisma.providerUsage.deleteMany();
      employees.people = ["bo", "cy", "dee", "eve", "fay"].map((slug) => ({ slug }));
      employees.searches.length = 0;
      employees.pages.length = 0;
      await moveTo(query, 30);
      await spend(query, costMicros);

      const lines = await captureConsoleLines(async () => {
        await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
      });

      expect(companyReads).toHaveLength(2);
      expect([employees.searches.length, employees.pages.length]).toEqual([searches, pages]);
      await expect(spent(query)).resolves.toBeLessThanOrEqual(1_250_000);
      await expect(listed(query)).resolves.toEqual(["ada"]);
      await expect(storedQuery(query)).resolves.toMatchObject({ employeesListedAt: NOW });
      expect(loggedLines(lines, "monthly_limit_reached")).toEqual([
        { message: "monthly_limit_reached", operation: OPERATION, queryId: query.id },
      ]);
    },
  );
});

describe("people who can't or mustn't be read, on D1 (integration)", () => {
  it.each([
    ["at once when it is refused for good", httpStatus.BAD_REQUEST, []],
    ["after a second try when it may pass", httpStatus.BAD_GATEWAY, [[RETRIED]]],
  ])("goes on without one person whose read fails, %s", async (_, status, failedTries) => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }, { slug: "bo" }, { slug: "cy" }]);
    employees.onPage = (slug) => (slug === "ada" ? Response.json({}, { status }) : null);
    const job = await askForEmployees(query);
    const answers = [];

    for (const _failed of failedTries) {
      answers.push(await deliver(job));
      await expect(listed(query)).resolves.toEqual([]);
    }

    expect(answers).toEqual(failedTries);
    const lines = await captureConsoleLines(async () => {
      await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    });
    await expect(listed(query)).resolves.toEqual(["bo", "cy"]);
    expect(loggedLines(lines, "employees_listed")).toMatchObject([
      { found: 3, kept: 2, dropped: { unread: 1 } },
    ]);
    expect(mockReportError).toHaveBeenLastCalledWith(expect.objectContaining({ status }), {
      extra: { phase: "competitor_employee_posts", queryId: query.id },
    });
  });

  it("keeps the old list and tries again when most people could not be read", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }, { slug: "bo" }]);
    await pollAndCollect(query);
    employees.people = Array.from({ length: 25 }, (_, index) => ({ slug: `p${String(index)}` }));
    employees.searches.length = 0;
    employees.pages.length = 0;
    employees.onPage = (slug) => (slug === "p0" ? null : tooMany());
    await moveTo(query, 30);
    const job = await askForEmployees(query);

    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(deliver(job)).resolves.toEqual([RETRIED]);
    await expect(listed(query)).resolves.toEqual(["ada", "bo"]);

    employees.onPage = null;
    await expect(deliver(job)).resolves.toEqual(["acknowledged"]);
    await expect(listed(query)).resolves.toHaveLength(10);
    expect(keysOf(employees.searches).size).toBe(1);
    await expect(spent(query)).resolves.toBe(2 * SEARCH_MICROS + 27 * PAGE_MICROS);
  });

  it.each([
    ["fails the job", httpStatus.BAD_GATEWAY, RETRIED],
    ["gives the job up", httpStatus.BAD_REQUEST, "acknowledged"],
  ])("%s when nobody can be read: HTTP %i", async (_, status, answer) => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }, { slug: "bo" }]);
    employees.onPage = () => Response.json({}, { status });

    await expect(pollAndCollect(query)).resolves.toEqual([answer]);
    expect(employees.pages).toHaveLength(2);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesListedAt: null });
  });

  it("stops at once when the balance is empty, without a list of only a few", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees(["ada", "bo", "cy"].map((slug) => ({ slug })));
    employees.onPage = (slug) =>
      slug === "ada"
        ? null
        : Response.json(
            { detail: { error: "insufficient_balance" } },
            { status: httpStatus.PAYMENT_REQUIRED, headers: { "X-Treg-Error": "1" } },
          );

    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    expect(employees.read()).toEqual(["ada", "bo"]);
    await expect(listed(query)).resolves.toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesListedAt: null });
  });

  it("never stores somebody removed under any address, and reads no page of one it knows", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees(["ada", "bo", "cy", "dee"].map((slug) => ({ slug })));
    await removePerson(searchAddress("ada"));
    await removePerson(memberAddress("bo"));
    await removePerson(publicAddress("cy"));

    const lines = await captureConsoleLines(async () => {
      await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);
    });

    await expect(listed(query)).resolves.toEqual(["dee"]);
    expect(loggedLines(lines, "employees_listed")).toMatchObject([
      { found: 4, kept: 1, dropped: { removed: 3 } },
    ]);
    expect(employees.read()).toEqual(["bo", "cy", "dee"]);

    employees.pages.length = 0;
    await moveTo(query, 30);
    await pollAndCollect(query);
    expect(employees.read()).toEqual(["dee"]);
  });

  it.each([
    ["public", publicAddress("ada")],
    ["member", memberAddress("ada")],
    ["search", searchAddress("ada")],
  ])("finds and deletes a listed person by their %s address", async (_, address) => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    new FakeEmployees([{ slug: "ada" }, { slug: "bo" }]);
    await pollAndCollect(query);
    const others = [publicAddress("ada"), memberAddress("ada"), searchAddress("ada")];

    await expect(findStoredPerson({ emails: [], links: [address] }, "")).resolves.toMatchObject({
      isRemoved: false,
      linkedProfiles: others.filter((url) => url !== address).toSorted(),
      names: ["ada Example"],
      records: { leads: 0, people: 1, signals: 0 },
    });
    await expect(removePerson(address)).resolves.toEqual({ leads: 0, people: 1, signals: 0 });

    await expect(listed(query)).resolves.toEqual(["bo"]);
    await expect(Promise.all(others.map(isOnRemovedList))).resolves.toEqual([true, true, true]);
  });

  it("removes a person whose posts are refused because they opted out", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    const employees = new FakeEmployees([{ slug: "ada" }, { slug: "bo" }]);
    await pollAndCollect(query);
    employees.onPage = (slug) =>
      slug === "ada"
        ? Response.json({}, { status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS })
        : null;
    await moveTo(query, 30);

    await expect(pollAndCollect(query)).resolves.toEqual(["acknowledged"]);

    await expect(listed(query)).resolves.toEqual(["bo"]);
    await expect(isOnRemovedList(publicAddress("ada"))).resolves.toBe(true);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("deletes daily who was not refreshed for 90 days, and who was removed meanwhile", async () => {
    const query = await subscribeTo("linkedin", COMPETITOR);
    new FakeEmployees(["ada", "bo", "cy"].map((slug) => ({ slug })));
    await pollAndCollect(query);
    const refreshed = async (slug: string, updatedAt: Date) =>
      prisma.competitorEmployee.updateMany({
        where: { profileUrl: publicAddress(slug) },
        data: { updatedAt },
      });
    await refreshed("ada", new Date(NOW.getTime() - 90 * time.ONE_DAY - 1));
    await refreshed("bo", new Date(NOW.getTime() - 90 * time.ONE_DAY));
    await prisma.removedPerson.create({ data: { profileHash: profileHash(searchAddress("cy")) } });

    await deleteOldSignals(NOW);
    await expect(listed(query)).resolves.toEqual(["bo", "cy"]);

    await finishRemovals(NOW);
    await expect(listed(query)).resolves.toEqual(["bo"]);
  });
});
