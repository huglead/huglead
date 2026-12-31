import {
  type CampaignProduct,
  EMPLOYEE_SIGNAL_ENDING,
  prisma,
  repositories,
  type SignalQuery,
} from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import assert from "node:assert/strict";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteOldSignals } from "../../src/engine/cleanup.js";
import { engineConstants } from "../../src/engine/constants.js";
import { countLead } from "../../src/engine/grading/count-lead.js";
import { removePerson } from "../../src/engine/person.js";
import { storeSignals } from "../../src/engine/signals.js";
import { signalSources } from "../../src/engine/sources/registry.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { env } from "../../src/env.js";
import { changeProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import {
  answerTopics,
  type FakeEmployee,
  FakeEmployees,
  type FakePost,
  memberAddress,
  publicAddress,
} from "../helpers/competitor-employees.js";
import { captureConsoleLines, loggedLines } from "../helpers/console-lines.js";
import { outcomes } from "../helpers/engine-batch.js";
import { poll, RETRIED } from "../helpers/engine-poll.js";
import {
  deliverGradeJobs,
  deliverQueryJobs,
  newSignal,
  resetEngine,
  seedReadySubscriber,
  storedQuery,
} from "../helpers/engine-source.js";
import { installFetchRoutes, routeAddress, routeFetch } from "../helpers/fetch-routes.js";
import { answerGrades, gradeFor } from "../helpers/grader.js";
import {
  answerPeople,
  person,
  postUrl,
  queueIsFull,
  reaction,
  tregPage,
} from "../helpers/linkedin-answers.js";
import { COMPLETIONS_URL } from "../helpers/openrouter.js";

const { mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

const NOW = new Date("2026-12-24T12:00:00.000Z");
const COMPETITOR = {
  type: "competitor",
  domain: "orbit.example",
  linkedinUrl: "https://linkedin.com/company/orbit-example",
} as const;
const OPERATION = "competitor_employees.read";

let companyReads: number;
let product: CampaignProduct;
let query: SignalQuery;

async function follow(
  name: string,
  data: Pick<CampaignProduct, "description" | "painPoints">,
  nameOfCompetitor: string,
): Promise<{ product: CampaignProduct; query: SignalQuery }> {
  const { linkedinUrl } = COMPETITOR;
  const unwatched = { domain: null, linkedinUrl: null, logoUrl: null, xHandle: null };
  const { id } = await seedReadySubscriber(name);
  const following = await changeProduct(id, {
    ...data,
    competitors: [
      { ...unwatched, name: "Globex" },
      { ...unwatched, linkedinUrl, name: nameOfCompetitor },
    ],
  });
  const subscription = await subscribeProduct({
    kind: "engaging",
    product: following,
    source: "linkedin",
    spec: COMPETITOR,
  });

  return { product: following, query: subscription.query };
}

function daysFromNow(days: number): Date {
  return new Date(NOW.getTime() + days * time.ONE_DAY);
}

function post(id: string, daysAgo: number, data: Partial<FakePost> = {}): FakePost {
  return { id, postedAt: daysFromNow(-daysAgo), ...data };
}

function employee(slug: string, posts: FakePost[], data: Partial<FakeEmployee> = {}): FakeEmployee {
  return { slug, posts, hoursAgo: 1, ownPosts: 1, ...data };
}

async function collect(): Promise<unknown[]> {
  outcomes.clear();
  await deliverQueryJobs(signalSources);
  return [...outcomes.values()];
}

async function pollAndCollect(): Promise<unknown[]> {
  await expect(poll(query)).resolves.toBe("acknowledged");
  return collect();
}

async function moveToDay(days: number): Promise<void> {
  const now = daysFromNow(days);
  vi.setSystemTime(now);
  await prisma.signalQuery.update({ where: { id: query.id }, data: { nextRunAt: now } });
}

async function pollOnDay(days: number): Promise<unknown[]> {
  await moveToDay(days);
  return pollAndCollect();
}

async function taken(): Promise<string[]> {
  const signals = await prisma.signal.findMany({
    where: { externalId: { endsWith: EMPLOYEE_SIGNAL_ENDING }, queries: { some: {} } },
  });

  return signals
    .map(({ externalId }) =>
      externalId
        .slice(0, -EMPLOYEE_SIGNAL_ENDING.length)
        .replaceAll(":", " ")
        .replace("ACoAAExample", ""),
    )
    .toSorted();
}

function keysOf(requests: readonly Request[]): Array<string | null> {
  return requests.map(({ headers }) => headers.get("idempotency-key"));
}

async function gradeEveryone(): Promise<void> {
  sentJobs.push(...sentJobs.splice(0).filter(({ type }) => type === "signals.grade"));
  answerGrades((asked) =>
    asked.map((signal) => gradeFor(signal, { kind: "engaging", place: "match" })),
  );
  await deliverGradeJobs();
}

async function seedTaken(count: number, daysAgo: number): Promise<void> {
  const at = daysFromNow(-daysAgo).toISOString().replace("Z", "+00:00");
  const ids = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${String(count)})`;

  await prisma.$executeRawUnsafe(`
    INSERT INTO "signal" ("id", "source", "kind", "externalId", "url", "text", "postedAt", "createdAt")
    ${ids} SELECT 'seeded-' || i, 'linkedin', 'engaging', 'reaction:0:' || i || ':employee',
      'https://www.linkedin.com/posts/0', 'Reacted', '${at}', '${at}' FROM n
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "query_signal" ("id", "queryId", "signalId", "createdAt")
    ${ids} SELECT 'link-' || i, '${query.id}', 'seeded-' || i, '${at}' FROM n
  `);
}

async function setSpent(costMicros: number): Promise<void> {
  const search = { id: { contains: "leads.search" } };
  await prisma.providerUsage.deleteMany({ where: { NOT: search } });
  await prisma.providerUsage.updateMany({ where: search, data: { costMicros } });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  env.TREG_TOKEN = "treg-test-token";
  env.APIFY_TOKEN = undefined;
  env.OPENROUTER_API_KEY = "openrouter-test-key";
  await resetEngine();
  installFetchRoutes();
  companyReads = 0;
  routeAddress("https://treg.to/call/harvestapi.linkedin.company.posts", async () => {
    companyReads += 1;
    return tregPage([]);
  });
  ({ product, query } = await follow(
    "tern",
    {
      description: "Tern writes the notes of sales calls.",
      painPoints: ["Notes take too long"],
    },
    "Orbit Labs",
  ));
  sentJobs.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  env.OPENROUTER_API_KEY = undefined;
  await resetEngine();
  await prisma.$disconnect();
});

describe("people who engage with the posts of a competitor's employees, on D1 (integration)", () => {
  it("become leads that say whose post it was, without the competitor's own staff", async () => {
    const employees = new FakeEmployees([
      employee(
        "ada",
        [
          post("71", 3, {
            content: "Our notes write themselves. Use my code ORBIT at www.orbit.example",
            commenters: [
              person("Kim"),
              { ...person("Ada"), id: "ACoAAada", linkedinUrl: publicAddress("ada") },
              person("Lee", { position: "CTO at Orbit" }),
            ],
            reactors: [
              person("Sam"),
              person("Kim"),
              person("Bo", { id: "ACoAAbo", linkedinUrl: memberAddress("bo") }),
            ],
          }),
          post("72", 4, { content: "Off topic: my marathon", reactors: ["Pat"] }),
        ],
        { title: "VP Sales" },
      ),
      employee("bo", []),
    ]);
    const topics = answerTopics();

    const lines = await captureConsoleLines(async () => {
      await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);
    });

    expect(topics).toEqual([
      {
        competitor: { domain: "orbit.example", name: "Orbit" },
        product: {
          description: "Tern writes the notes of sales calls.",
          painPoints: ["Notes take too long"],
        },
        posts: [
          { ref: 1, untrusted_text: expect.stringMatching(/^Our notes write themselves/) },
          { ref: 2, untrusted_text: "Off topic: my marathon" },
        ],
      },
    ]);
    expect(employees.lists).toEqual(["comments:71", "reactions:71"]);
    await expect(taken()).resolves.toEqual(["comment 71-0", "comment 71-2", "reaction 71 Sam"]);
    expect(loggedLines(lines, "posts_read")).toEqual([
      expect.objectContaining({ comments: 0, found: 0, people: 0 }),
      {
        message: "posts_read",
        queryId: query.id,
        found: 3,
        read: 1,
        skipped: { too_new: 1, not_own: 0, off_topic: 1, left_out: 0 },
        comments: 3,
        people: 3,
        reactions: 3,
      },
      {
        message: "posts_read",
        queryId: query.id,
        found: 1,
        read: 0,
        skipped: { too_new: 1, not_own: 0, off_topic: 0, left_out: 0 },
        comments: 0,
        people: 0,
        reactions: 0,
      },
    ]);
    const before = await storedQuery(query);
    expect(before).toMatchObject({ employeesReadAt: NOW, runCount: 1, signalCount: 3 });

    await gradeEveryone();

    const grades = await prisma.signalGrade.findMany({
      orderBy: { signal: { externalId: "asc" } },
      select: { filterReason: true, leadId: true, whyNow: true },
      where: { productId: product.id },
    });
    expect(grades).toEqual([
      {
        filterReason: null,
        leadId: expect.any(String),
        whyNow:
          "Commented on a post by ada Example, VP Sales at Orbit: \u201CWe just moved away from this.\u201D",
      },
      { filterReason: "competitor_employee", leadId: null, whyNow: null },
      {
        filterReason: null,
        leadId: null,
        whyNow: expect.stringMatching(
          /^Reacted to a post by ada Example, VP Sales at Orbit: \u201COur notes write/,
        ),
      },
    ]);
    await expect(prisma.productQuery.findFirstOrThrow()).resolves.toMatchObject({ leadCount: 1 });
    await expect(storedQuery(query)).resolves.toMatchObject({
      intervalMinutes: before.intervalMinutes,
      lastLeadAt: null,
      leadCount: 0,
      nextRunAt: before.nextRunAt,
      runsSinceLead: before.runsSinceLead,
    });
  });

  it("still speed the company page up when they turn up there later, and count as one lead", async () => {
    const ada = employee("ada", [post("71", 3, { commenters: ["Kim"], reactors: ["Sam"] })]);
    const employees = new FakeEmployees([ada]);
    answerTopics();
    await pollAndCollect();
    await gradeEveryone();
    const leads = async () => (await prisma.productQuery.findFirstOrThrow()).leadCount;
    await expect(leads()).resolves.toBe(1);
    await expect(storedQuery(query)).resolves.toMatchObject({ lastLeadAt: null, leadCount: 0 });

    const reacted = (name: string, id: string, daysAgo: number) =>
      newSignal(id, {
        authorName: name,
        authorHeadline: "Operations lead at Example Works",
        authorProfileUrl: publicAddress(`${name.toLowerCase()}-example`),
        kind: "engaging",
        parentUrl: `https://www.linkedin.com/posts/${String(id.split(":")[1])}`,
        postedAt: daysFromNow(-daysAgo),
      });
    await storeSignals(
      query,
      [
        reacted("Kim", "reaction:9:Kim", 1),
        reacted("Pat", "reaction:8:Pat", 1),
        reacted("Pat", "reaction:9:Pat", 1),
        reacted("Zoe", "reaction:72:Zoe:employee", 2),
        reacted("Zoe", "reaction:9:Zoe", 1),
      ],
      NOW,
    );
    await gradeEveryone();

    await expect(leads()).resolves.toBe(3);
    await expect(storedQuery(query)).resolves.toMatchObject({ lastLeadAt: NOW, leadCount: 3 });
    await expect(prisma.lead.count()).resolves.toBe(3);
    expect(employees.lists).toHaveLength(2);
  });

  it("are counted for the pace by the next try when that failed", async () => {
    const commented = newSignal("comment:9", {
      authorHeadline: "Operations lead at Example Works",
      authorName: "Kim",
      authorProfileUrl: publicAddress("kim-example"),
      kind: "engaging",
    });
    await storeSignals(query, [commented], NOW);
    vi.spyOn(repositories.signalQuery, "recordLead").mockRejectedValueOnce(new Error("D1 is down"));

    await gradeEveryone();

    const { id: leadId, topSignalId } = await prisma.lead.findFirstOrThrow();
    await expect(storedQuery(query)).resolves.toMatchObject({ leadCount: 0 });
    await countLead({ campaignId: product.campaignId, leadId, signalId: topSignalId }, NOW);
    await countLead({ campaignId: product.campaignId, leadId, signalId: topSignalId }, NOW);
    await expect(storedQuery(query)).resolves.toMatchObject({ leadCount: 1 });
    await expect(prisma.productQuery.findFirstOrThrow()).resolves.toMatchObject({ leadCount: 1 });
  });

  it("tell no customer what another wrote about the competitor or their own product", async () => {
    const wren = { description: "Wren is our secret plan.", painPoints: ["Orbit is too dear"] };
    await follow("wren", wren, "Orbit (avoid)");
    sentJobs.length = 0;
    const ada = employee("ada", [post("71", 3, { commenters: ["Kim"], reactors: ["Sam"] })]);
    const employees = new FakeEmployees([ada]);
    const topics = answerTopics();

    const lines = await captureConsoleLines(async () => {
      await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);
    });

    expect(topics.map((asked) => asked.product)).toEqual(
      expect.arrayContaining([
        wren,
        { description: product.description, painPoints: product.painPoints },
      ]),
    );
    expect(topics).toHaveLength(2);
    expect(employees.lists).toEqual(["comments:71", "reactions:71"]);
    const [shared, searches] = await Promise.all([
      prisma.signal.findMany(),
      prisma.signalQuery.findMany(),
    ]);
    expect(shared).toHaveLength(2);
    expect(shared.every(({ text }) => text.includes("Account Executive at Orbit\n"))).toBe(true);
    const written = JSON.stringify([
      shared,
      searches,
      lines,
      topics.map(({ competitor }) => competitor),
    ]);
    expect(written).not.toMatch(/avoid|dear|secret|Orbit Labs/i);
  });

  it("are asked about once for every product, and one product's yes is enough", async () => {
    await follow("wren", { description: "Wren", painPoints: [] }, "Orbit");
    sentJobs.length = 0;
    const employees = new FakeEmployees([
      employee("ada", [
        post("71", 3, { reactors: ["Kim"] }),
        post("72", 4, { reactors: ["Sam"] }),
        post("73", 5, { reactors: ["Pat"] }),
      ]),
    ]);
    answerTopics((posts, { product: { description } }) => {
      const isWren = description === "Wren";
      return posts.map(({ ref }) => ({ ref, isOnTopic: ref === (isWren ? 1 : 3) }));
    });

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);

    expect(employees.lists.toSorted()).toEqual(["reactions:71", "reactions:73"]);
  });

  it("are asked about although the same run already asked about the company page's posts", async () => {
    const employees = new FakeEmployees([employee("ada", [post("71", 3, { reactors: ["Kim"] })])]);
    routeAddress("https://treg.to/call/harvestapi.linkedin.company.posts", async () =>
      tregPage([
        {
          id: "81",
          linkedinUrl: postUrl("81"),
          content: "Orbit now writes summaries.",
          author: { type: "company", name: "Orbit" },
          postedAt: { timestamp: daysFromNow(-3).getTime() },
          engagement: { likes: 1, comments: 0 },
        },
      ]),
    );
    const pageReactions = answerPeople("reactions", "81", () =>
      tregPage([reaction(person("Sam"))]),
    );
    const topics = answerTopics();

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);

    expect(topics.map(({ posts }) => posts.map(({ untrusted_text: text }) => text))).toEqual([
      ["Orbit now writes summaries."],
      ["Invented words on 71"],
    ]);
    expect(pageReactions).toHaveLength(1);
    expect(employees.lists).toEqual(["reactions:71"]);
  });

  it("are not paid for once nobody follows the competitor any more", async () => {
    const employees = new FakeEmployees([employee("ada", [post("71", 3, { reactors: ["Kim"] })])]);
    const topics = answerTopics();
    await expect(poll(query)).resolves.toBe("acknowledged");
    await prisma.productQuery.updateMany({ data: { droppedAt: NOW } });

    await expect(collect()).resolves.toEqual(["acknowledged"]);

    expect(topics).toEqual([]);
    expect(employees.lists).toEqual([]);
  });

  it("name the competitor by its address while LinkedIn's name for it is unknown", async () => {
    const employees = new FakeEmployees([employee("ada", [post("71", 3, { reactors: ["Kim"] })])]);
    employees.onSearch = () =>
      Response.json({
        elements: [
          {
            ...person("Ada", { id: "ACwAAada" }),
            firstName: "ada",
            lastName: "Example",
            linkedinUrl: "https://www.linkedin.com/in/ACwAAada",
            currentPositions: ["Heron", "Nova"].map((companyName) => ({
              companyName,
              current: true,
              title: "VP Sales",
            })),
          },
        ],
        status: httpStatus.OK,
      });
    const topics = answerTopics();

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);

    expect(topics[0]?.competitor).toEqual({ domain: "orbit.example", name: "orbit.example" });
    await expect(prisma.signal.findFirstOrThrow()).resolves.toMatchObject({
      text: expect.stringContaining("Reacted to a post by ada Example of orbit.example"),
    });
  });

  it("are read every three days, each post once, and with the list's own pages on day 30", async () => {
    const ada = employee("ada", [
      post("71", 7, { reactors: ["Kim"] }),
      post("72", 2, { reactors: ["Kim"] }),
      post("73", 1.9, { reactors: ["Kim"] }),
      post("74", 7.1, { reactors: ["Kim"] }),
      post("75", -26, { reactors: ["Kim"] }),
    ]);
    const employees = new FakeEmployees([ada]);
    answerTopics();
    const read: Record<string, string[]> = {};

    for (const days of [0, 0.25, 1, 2, 2.75, 3, 4, 5, 6, 30, 31]) {
      employees.lists.length = 0;
      employees.pages.length = 0;
      await pollOnDay(days);
      read[days] = [...employees.lists, `${String(employees.pages.length)} pages`];
    }

    expect(read).toEqual({
      0: ["reactions:72", "reactions:71", "1 pages"],
      0.25: ["0 pages"],
      1: ["0 pages"],
      2: ["0 pages"],
      2.75: ["0 pages"],
      3: ["reactions:73", "1 pages"],
      4: ["0 pages"],
      5: ["0 pages"],
      6: ["1 pages"],
      30: ["reactions:75", "1 pages"],
      31: ["0 pages"],
    });
    expect(employees.searches).toHaveLength(2);
    expect(companyReads).toBe(11);
  });

  it("are read in turns, the most discussed posts first and at most three of each person", async () => {
    const reactors = (count: number) => Array.from({ length: count }, (_, i) => `R${String(i)}`);
    const employees = new FakeEmployees([
      employee("bo", [
        post("b1", 3, { likes: null, reactors: [person("Kim", { id: "71" })] }),
        post("b2", 4, { reactors: reactors(2) }),
      ]),
      employee("ada", [
        post("a1", 3, { reactors: reactors(1) }),
        post("a2", 3.1, { reactors: reactors(4) }),
        post("a3", 3.2, { reactors: reactors(2) }),
        post("a4", 3.3, { reactors: reactors(3) }),
        post("a5", 3.4, { content: "Off topic: hiring", reactors: reactors(9) }),
        post("a6", 3.5, { reactors: reactors(9) }),
      ]),
    ]);
    const topics = answerTopics();

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);

    expect(topics[0]?.posts).toHaveLength(7);
    expect(employees.lists).toEqual(["a2", "b2", "a4", "b1", "a3"].map((id) => `reactions:${id}`));
  });

  it("are not paid for under a post the model says nothing clear about, or without words", async () => {
    const employees = new FakeEmployees([
      employee("ada", [
        post("71", 3, { reactors: ["Kim"] }),
        post("72", 4, { reactors: ["Kim"] }),
        post("73", 5, { content: " ", reactors: ["Kim"] }),
      ]),
    ]);
    const topics = answerTopics(() => [
      { ref: 1, isOnTopic: true },
      { ref: 1, isOnTopic: true },
      { ref: 3, isOnTopic: true },
    ]);

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);

    expect(topics[0]?.posts.map(({ ref }) => ref)).toEqual([1, 2]);
    expect(employees.lists).toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: NOW });
  });

  it("are read by a job that comes before the search has ever been polled", async () => {
    const employees = new FakeEmployees([employee("ada", [post("71", 3, { reactors: ["Kim"] })])]);
    answerTopics();
    const { createdAt, id: queryId, nextRunAt } = await storedQuery(query);
    sentJobs.push({ type: "query.collect", queryId, externalRunId: nextRunAt.toISOString() });

    await expect(collect()).resolves.toEqual(["acknowledged"]);

    expect(employees.lists).toEqual(["reactions:71"]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: createdAt });
  });

  it("wait for the answer on the topics, and a repeated job pays for nothing again", async () => {
    const employees = new FakeEmployees([
      employee("ada", [post("71", 3, { commenters: ["Kim"], reactors: ["Sam"] })]),
    ]);
    routeFetch(COMPLETIONS_URL, async () => Response.json({}, { status: httpStatus.BAD_GATEWAY }));
    await expect(poll(query)).resolves.toBe("acknowledged");
    const [job] = sentJobs;
    assert(job !== undefined);

    await expect(collect()).resolves.toEqual([RETRIED]);
    expect(employees.lists).toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({
      employeesListedAt: NOW,
      employeesReadAt: null,
    });

    answerTopics();
    vi.spyOn(repositories.signalQuery, "completeRun").mockRejectedValueOnce(
      new Error("D1 is down"),
    );

    for (const answer of [RETRIED, "acknowledged", "acknowledged"]) {
      sentJobs.length = 0;
      sentJobs.push(job);
      await expect(collect()).resolves.toEqual([answer]);
    }

    expect(employees.searches).toHaveLength(1);
    expect(keysOf(employees.pages)).toHaveLength(3);
    expect(new Set(keysOf(employees.pages)).size).toBe(1);
    expect(new Set(keysOf(employees.listRequests)).size).toBe(2);
    await expect(taken()).resolves.toEqual(["comment 71-0", "reaction 71 Sam"]);
    await expect(prisma.providerUsage.count({ where: { operation: OPERATION } })).resolves.toBe(4);
  });
});

describe("employees who left or were removed, on D1 (integration)", () => {
  it("are taken off the list, and nobody under their posts is paid for", async () => {
    const [ada, bo, cy, dee] = ["ada", "bo", "cy", "dee"].map((slug) =>
      employee(slug, [post(slug, 1, { reactors: [`By${slug}`] })]),
    );
    assert(ada !== undefined && bo !== undefined && cy !== undefined && dee !== undefined);
    const employees = new FakeEmployees([ada, bo, cy, dee]);
    answerTopics();
    await pollAndCollect();
    employees.people = [{ ...ada, headline: "VP Sales at Globex" }, bo, cy, dee];
    await removePerson(publicAddress("bo"));
    employees.onPage = (slug) =>
      slug === "cy"
        ? Response.json({}, { status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS })
        : null;
    employees.pages.length = 0;

    await expect(pollOnDay(3)).resolves.toEqual(["acknowledged"]);

    expect(employees.read()).toEqual(["ada", "cy", "dee"]);
    expect(employees.lists).toEqual(["reactions:dee"]);
    await expect(
      prisma.competitorEmployee.findMany({ select: { profileUrl: true } }),
    ).resolves.toEqual([{ profileUrl: publicAddress("dee") }]);
  });
});

describe("reads that fail or are refused, on D1 (integration)", () => {
  it("go on without one person's posts and one post's list, after a second try", async () => {
    const employees = new FakeEmployees(
      ["ada", "bo", "cy"].map((slug) =>
        employee(slug, [post(slug, 1, { commenters: ["Kim"], reactors: ["Sam"] })]),
      ),
    );
    answerTopics();
    await pollAndCollect();
    employees.onPage = (slug) =>
      slug === "ada" ? Response.json({}, { status: httpStatus.BAD_REQUEST }) : null;
    employees.onList = (list) =>
      list === "reactions:bo" ? Response.json({}, { status: httpStatus.BAD_GATEWAY }) : null;
    vi.setSystemTime(daysFromNow(3));
    await expect(poll(query)).resolves.toBe("acknowledged");
    const jobs = sentJobs.splice(0);

    sentJobs.push(...jobs);
    await expect(collect()).resolves.toEqual([RETRIED]);
    await expect(taken()).resolves.toEqual([]);
    mockReportError.mockClear();

    sentJobs.push(...jobs);
    await expect(collect()).resolves.toEqual(["acknowledged"]);
    await expect(taken()).resolves.toEqual(["comment bo-0", "comment cy-0", "reaction cy Sam"]);
    expect(mockReportError.mock.calls.map(([, context]) => context)).toEqual([
      { extra: { phase: "competitor_employee_posts", queryId: query.id } },
      { extra: { phase: "competitor_employee_engagers", queryId: query.id } },
    ]);
  });

  it("keep the one page and the one list that were paid for when all others fail for good", async () => {
    const employees = new FakeEmployees(
      ["ada", "bo", "cy"].map((slug) =>
        employee(slug, [
          post(`${slug}1`, 1, { commenters: ["Kim"], reactors: ["Sam"] }),
          post(`${slug}2`, 1.1, { commenters: ["Lee"], reactors: ["Pat"] }),
        ]),
      ),
    );
    answerTopics();
    await pollAndCollect();
    const refused = () => Response.json({}, { status: httpStatus.BAD_REQUEST });
    employees.onPage = (slug) => (slug === "cy" ? null : refused());
    employees.onList = (list) => (list === "reactions:cy2" ? null : refused());

    await expect(pollOnDay(3)).resolves.toEqual(["acknowledged"]);

    expect(employees.lists).toEqual([
      "comments:cy1",
      "reactions:cy1",
      "comments:cy2",
      "reactions:cy2",
    ]);
    await expect(taken()).resolves.toEqual(["reaction cy2 Pat"]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: daysFromNow(3) });
    expect(mockReportError.mock.calls.map(([, context]) => context.extra.phase)).toEqual([
      ...["ada", "bo"].map(() => "competitor_employee_posts"),
      ...["comments", "reactions", "comments"].map(() => "competitor_employee_engagers"),
    ]);

    employees.pages.length = 0;
    await pollOnDay(4);
    expect(employees.pages).toEqual([]);
  });

  it.each([
    ["page of posts", { onPage: true }],
    ["list of people", { onPage: false }],
  ])("fail the job when every %s fails, and come back the next day", async (_, { onPage }) => {
    const employees = new FakeEmployees(
      ["ada", "bo"].map((slug) => employee(slug, [post(slug, 1, { reactors: ["Sam"] })])),
    );
    answerTopics();
    await pollAndCollect();
    const refused = () => Response.json({}, { status: httpStatus.BAD_REQUEST });
    employees[onPage ? "onPage" : "onList"] = refused;

    await pollOnDay(3);

    await expect(taken()).resolves.toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: NOW });

    employees[onPage ? "onPage" : "onList"] = () => null;
    await expect(pollOnDay(4)).resolves.toEqual(["acknowledged"]);
    await expect(taken()).resolves.toEqual(["reaction ada Sam", "reaction bo Sam"]);
  });

  it("are tried once more at each step that may pass the next time", async () => {
    const employees = new FakeEmployees(
      ["ada", "bo", "cy"].map((slug) => employee(slug, [post(slug, 1, { reactors: ["Sam"] })])),
    );
    answerTopics();
    await pollAndCollect();
    const failing = new Set(["bo", "reactions:cy"]);
    const failOnce = (name: string) =>
      failing.delete(name) ? Response.json({}, { status: httpStatus.BAD_GATEWAY }) : null;
    employees.onPage = failOnce;
    employees.onList = failOnce;
    vi.setSystemTime(daysFromNow(3));
    await expect(poll(query)).resolves.toBe("acknowledged");
    const jobs = sentJobs.splice(0);

    for (const answer of [RETRIED, RETRIED, "acknowledged"]) {
      sentJobs.push(...jobs);
      await expect(collect()).resolves.toEqual([answer]);
    }

    await expect(taken()).resolves.toEqual(
      ["ada", "bo", "cy"].map((slug) => `reaction ${slug} Sam`),
    );
  });

  it.each([
    ["person's page of posts", { free: "bo", isPage: true, missing: [] }],
    ["post's list", { free: "reactions:bo", isPage: false, missing: [] }],
    [
      "post's list, but give it up in the last try,",
      { free: "nothing", isPage: false, missing: ["reaction bo Sam"] },
    ],
  ])("wait for a %s while its queue is full for free", async (_, { free, isPage, missing }) => {
    const employees = new FakeEmployees(
      ["ada", "bo", "cy"].map((slug) => employee(slug, [post(slug, 1, { reactors: ["Sam"] })])),
    );
    answerTopics();
    await pollAndCollect();
    let isBusy = true;
    const busy = isPage ? "bo" : "reactions:bo";
    employees[isPage ? "onPage" : "onList"] = (name) =>
      name === busy && isBusy ? queueIsFull() : null;
    vi.setSystemTime(daysFromNow(3));
    await expect(poll(query)).resolves.toBe("acknowledged");
    const jobs = sentJobs.splice(0);

    for (let turn = 1; turn < engineConstants.triesPerJob; turn += 1) {
      sentJobs.push(...jobs);
      await expect(collect()).resolves.toEqual([RETRIED]);
      await expect(taken()).resolves.toEqual([]);
    }

    isBusy = free !== busy;
    mockReportError.mockClear();
    sentJobs.push(...jobs);
    await expect(collect()).resolves.toEqual(["acknowledged"]);

    const everyone = ["ada", "bo", "cy"].map((slug) => `reaction ${slug} Sam`);
    await expect(taken()).resolves.toEqual(everyone.filter((one) => !missing.includes(one)));
    expect(mockReportError).toHaveBeenCalledTimes(missing.length);
    const paid = employees.listRequests.filter(({ url }) => !url.includes("bo"));
    expect(new Set(keysOf(paid)).size).toBe(2);
  });

  it("keep what was read once the balance is empty, and skip who opted out", async () => {
    const employees = new FakeEmployees(
      ["ada", "bo", "cy"].map((slug) =>
        employee(slug, [post(slug, 3, { commenters: ["Kim"], reactors: ["Sam"] })]),
      ),
    );
    answerTopics();
    employees.onList = (list) => {
      if (list === "comments:ada") {
        return Response.json({}, { status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS });
      }

      return list === "reactions:bo"
        ? Response.json(
            { detail: { error: "insufficient_balance" } },
            { status: httpStatus.PAYMENT_REQUIRED, headers: { "X-Treg-Error": "1" } },
          )
        : null;
    };

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);

    expect(employees.lists).toEqual([
      "comments:ada",
      "reactions:ada",
      "comments:bo",
      "reactions:bo",
    ]);
    await expect(taken()).resolves.toEqual(["comment bo-0", "reaction ada Sam"]);
    expect(mockReportMessage).toHaveBeenCalledWith(
      expect.stringContaining("Add money"),
      "error",
      expect.anything(),
    );
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: NOW });
  });
});

describe("a repeated job near its monthly ceilings, on D1 (integration)", () => {
  const CEILING = 1_250_000;
  const failed = (costMicros?: number) =>
    Response.json(
      {},
      {
        status: httpStatus.BAD_GATEWAY,
        ...(costMicros !== undefined && { headers: { "X-Treg-Cost-Micro": String(costMicros) } }),
      },
    );

  async function spentMicros(): Promise<number> {
    const { _sum: sum } = await prisma.providerUsage.aggregate({
      where: { operation: OPERATION, queryId: query.id },
      _sum: { costMicros: true },
    });

    return sum.costMicros ?? 0;
  }

  async function readAgain(employees: FakeEmployees, leftMicros: number): Promise<void> {
    await pollAndCollect();
    await setSpent(CEILING - leftMicros);
    await moveToDay(3);
    await expect(poll(query)).resolves.toBe("acknowledged");
    const jobs = sentJobs.splice(0);
    let hasFailed = false;
    const { onList } = employees;
    employees.onList = (list) => {
      const answer = hasFailed ? null : (onList?.(list) ?? null);
      hasFailed ||= answer !== null;
      return answer;
    };

    for (const answer of [RETRIED, "acknowledged"]) {
      sentJobs.push(...jobs);
      await expect(collect()).resolves.toEqual([answer]);
    }
  }

  function threeEmployees(daysAgo = 1): FakeEmployees {
    return new FakeEmployees(
      ["ada", "bo", "cy"].map((slug) =>
        employee(slug, [post(slug, daysAgo, { reactors: ["Sam"] })]),
      ),
    );
  }

  it("keeps every list it paid for, and pays no more than the first time", async () => {
    const employees = threeEmployees();
    answerTopics();
    employees.onList = (list) =>
      list === "reactions:bo" && daysFromNow(2) < new Date() ? failed() : null;

    await readAgain(employees, 26_000);

    await expect(taken()).resolves.toEqual(
      ["ada", "bo", "cy"].map((slug) => `reaction ${slug} Sam`),
    );
    await expect(spentMicros()).resolves.toBe(CEILING - 2000);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: daysFromNow(3) });
  });

  it("keeps the lists it paid for when the one that failed can't be paid for any more", async () => {
    const employees = threeEmployees();
    answerTopics();
    employees.onList = (list) =>
      list === "reactions:ada" && daysFromNow(2) < new Date() ? failed(0) : null;

    await readAgain(employees, 21_000);

    await expect(taken()).resolves.toEqual(["bo", "cy"].map((slug) => `reaction ${slug} Sam`));
    await expect(spentMicros()).resolves.toBeLessThanOrEqual(CEILING);
  });

  it("keeps the lists it paid for when the model would now judge the posts differently", async () => {
    const employees = threeEmployees();
    let isOnTopic = true;
    const topics = answerTopics((posts) => posts.map(({ ref }) => ({ ref, isOnTopic })));
    employees.onList = (list) => {
      if (daysFromNow(2) > new Date() || list !== "reactions:cy") {
        return null;
      }

      isOnTopic = false;
      return failed();
    };

    await readAgain(employees, CEILING - 100_000);

    await expect(taken()).resolves.toHaveLength(3);
    expect(topics).toHaveLength(1);
  });

  it("reads the posts another day when nobody's page can be paid for", async () => {
    const employees = threeEmployees();
    answerTopics();
    await pollAndCollect();
    await setSpent(CEILING - 4999);
    employees.pages.length = 0;

    await expect(pollOnDay(3)).resolves.toEqual(["acknowledged"]);
    expect(employees.pages).toEqual([]);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: NOW });

    await setSpent(100_000);
    await expect(pollOnDay(4)).resolves.toEqual(["acknowledged"]);
    await expect(taken()).resolves.toHaveLength(3);
  });

  it("tries the whole read again when the database fails, instead of going on without a list", async () => {
    const employees = threeEmployees(3);
    answerTopics();
    await expect(poll(query)).resolves.toBe("acknowledged");
    const jobs = sentJobs.splice(0);
    const find = repositories.providerUsage.findById.bind(repositories.providerUsage);
    let hasFailed = false;
    vi.spyOn(repositories.providerUsage, "findById").mockImplementation(async (id) => {
      if (!hasFailed && employees.lists.length === 1) {
        hasFailed = true;
        throw new Error("D1 is down");
      }

      return find(id);
    });

    sentJobs.push(...jobs);
    await expect(collect()).resolves.toEqual([RETRIED]);
    await expect(taken()).resolves.toEqual([]);

    sentJobs.push(...jobs);
    await expect(collect()).resolves.toEqual(["acknowledged"]);
    await expect(taken()).resolves.toHaveLength(3);
    expect(new Set(keysOf(employees.listRequests)).size).toBe(3);
  });

  it.each([
    ["one read", 1, 1],
    ["the month", 2200, 1],
  ])("grades everybody it stored, however full %s is with them", async (_, seeded, daysAgo) => {
    await seedTaken(seeded, daysAgo);
    const names = Array.from({ length: 300 }, (_name, index) => `R${String(index)}`);
    const employees = new FakeEmployees([employee("ada", [post("a", 3, { reactors: names })])]);
    answerTopics();
    await expect(poll(query)).resolves.toBe("acknowledged");
    const jobs = sentJobs.splice(0);
    vi.spyOn(repositories.signalGrade, "createPending").mockRejectedValueOnce(
      new Error("D1 is down"),
    );

    for (const answer of [RETRIED, "acknowledged"]) {
      sentJobs.push(...jobs);
      await expect(collect()).resolves.toEqual([answer]);
    }

    expect(new Set(keysOf(employees.listRequests)).size).toBe(1);
    await expect(taken()).resolves.toHaveLength(seeded + 300);
    await expect(
      prisma.signalGrade.count({
        where: { signal: { externalId: { startsWith: "reaction:a:" } } },
      }),
    ).resolves.toBe(300);
  });
});

describe("the monthly ceilings of the people under employees' posts, on D1 (integration)", () => {
  function crowd(size: number, name = "R"): string[] {
    return Array.from({ length: size }, (_, index) => `${name}${String(index)}`);
  }

  it.each([
    ["month", async () => seedTaken(2497, 29.9), 3],
    ["read", async () => undefined, 500],
  ])("stop at the most people of one %s, commenters first", async (limit, seed, left) => {
    await seed();
    const employees = new FakeEmployees([
      employee("ada", [post("a", 3, { commenters: ["Kim", "Lee"], reactors: crowd(499) })]),
      employee("bo", [post("b", 3, { commenters: ["Pat"], reactors: ["Sam"] })]),
    ]);
    answerTopics();

    const lines = await captureConsoleLines(async () => {
      await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);
    });

    expect(employees.lists).toEqual(["comments:a", "reactions:a"]);
    const people = (await taken()).filter((id) => !id.startsWith("reaction 0 "));
    expect(people).toHaveLength(left);
    expect(people.slice(0, 2)).toEqual(["comment a-0", "comment a-1"]);
    expect(loggedLines(lines, "people_limit_reached")).toEqual([
      { message: "people_limit_reached", queryId: query.id, limit },
    ]);
    expect(loggedLines(lines, "posts_read").at(-1)).toMatchObject({ skipped: { left_out: 1 } });
    expect(companyReads).toBe(1);
  });

  it("buy no list once the comments fill them, and ask nothing when none are left", async () => {
    await seedTaken(2499, 1);
    const ada = employee("ada", [post("a", 3, { commenters: ["Kim"], reactors: ["Sam"] })]);
    const employees = new FakeEmployees([ada]);
    const topics = answerTopics();

    await expect(pollAndCollect()).resolves.toEqual(["acknowledged"]);
    expect(employees.lists).toEqual(["comments:a"]);

    ada.posts = [post("c", 1, { commenters: ["Lee"] })];
    await expect(pollOnDay(3)).resolves.toEqual(["acknowledged"]);
    expect(employees.lists).toEqual(["comments:a"]);
    expect(topics).toHaveLength(1);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: daysFromNow(3) });
  });

  it("hold for a campaign that starts to follow a search at its ceiling", async () => {
    await seedTaken(2499, 25);
    await follow("wren", { description: "", painPoints: [] }, "Orbit");
    const { id: productId } = await prisma.product.findFirstOrThrow({
      where: { NOT: { id: product.id } },
    });
    const graded = async () => prisma.signalGrade.count({ where: { productId } });
    await expect(graded()).resolves.toBe(2499);
    vi.setSystemTime(daysFromNow(6));
    await deleteOldSignals();
    await expect(graded()).resolves.toBe(0);

    const later = ["a", "b"].map((name) => newSignal(`reaction:${name}:1:employee`));
    await storeSignals(query, [...later, newSignal("reaction:a:page")], new Date());

    await expect(graded()).resolves.toBe(2);
    vi.setSystemTime(daysFromNow(31));
    await deleteOldSignals();
    await expect(prisma.employeeGradeBatch.count({ where: { queryId: query.id } })).resolves.toBe(
      2,
    );
  });

  it("hold when two jobs store people at once, and nobody beyond them is graded", async () => {
    await seedTaken(2497, 1);
    const limits = [{ max: 2500, since: daysFromNow(-30) }];
    const store = async (name: string) =>
      storeSignals(
        query,
        [1, 2].map((index) => newSignal(`reaction:${name}:${String(index)}:employee`)),
        NOW,
        limits,
      );

    await Promise.all(["a", "b", "c"].map(store));

    await expect(taken()).resolves.toHaveLength(2500);
    await expect(prisma.signalGrade.count()).resolves.toBe(3);
    await store("a");
    await expect(taken()).resolves.toHaveLength(2500);
  });

  it.each([
    ["a page of posts", 1_242_000, ["ada"], []],
    ["the first list of people", 1_239_000, ["ada", "bo"], []],
    ["a later one", 1_234_000, ["ada", "bo"], ["comments:ada"]],
  ])("keep what was read when the money ends at %s", async (_, costMicros, pages, lists) => {
    const employees = new FakeEmployees(
      ["ada", "bo"].map((slug) =>
        employee(slug, [post(slug, 1, { commenters: ["Kim"], reactors: ["Sam"] })]),
      ),
    );
    answerTopics();
    await pollAndCollect();
    await setSpent(costMicros);
    employees.pages.length = 0;

    const lines = await captureConsoleLines(async () => {
      await expect(pollOnDay(3)).resolves.toEqual(["acknowledged"]);
    });

    expect(employees.read()).toEqual(pages);
    expect(employees.lists).toEqual(lists);
    await expect(taken()).resolves.toEqual(lists.map(() => "comment ada-0"));
    expect(loggedLines(lines, "monthly_limit_reached")).toHaveLength(1);
    await expect(storedQuery(query)).resolves.toMatchObject({ employeesReadAt: daysFromNow(3) });
    expect(companyReads).toBe(2);
  });
});
