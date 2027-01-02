import { e2e, errors, httpStatus, limits } from "@huglead/shared/constants";
import {
  LeadUsageResponseSchema,
  OrganizationResponseSchema,
  ProductAnalysisResponseSchema,
} from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreviewStart } from "../../src/services/preview.service.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { deliverEach, jobsOf, type JobsRun } from "../helpers/engine-jobs.js";
import { seedLeads } from "../helpers/engine-leads.js";
import {
  deliverQueryJobs,
  gradeJobsOf,
  memorySource,
  newSignal,
  phraseQuery,
  pollResult,
  resetEngine,
  storedQuery,
} from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { answerGrades } from "../helpers/grader.js";
import {
  deleteStarters,
  ORGANIZATION_SLUG_PREFIX,
  seedOwned,
  seedProductOf,
  seedStarter,
  setCreator,
  subscribePaying,
} from "../helpers/preview.js";
import { sessionClient, sessionFor } from "../helpers/session-client.js";

const { mockGetSession, stage } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  stage: { launchStage: "beta" },
}));

vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("@huglead/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@huglead/shared/constants")>();

  return Object.defineProperty({ ...actual }, "launchStage", { get: () => stage.launchStage });
});

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { cronExpressions, runCron } = await import("../../src/cron.js");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { dispatchDueQueries } = await import("../../src/engine/dispatcher.js");
const { storeSignals } = await import("../../src/engine/signals.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");
const { previewService } = await import("../../src/services/index.js");

type Starter = PreviewStart["user"];
type Product = Awaited<ReturnType<typeof seedOwned>>;

const LIMIT = limits.MAX_BETA_LEADS_PER_ACCOUNT;
const NOW = new Date();
const TEST_TIMEOUT_MS = 60_000;
const REFUSED = { reason: "lead_limit_reached", status: "refused" };
const JOBS_THAT_FIND_NO_LEADS: JobsRun = {
  "company.brand": "paid",
  "content.look": "paid",
  "content.news": "paid",
  "content.send": "paid",
  "content.write": "paid",
  "digest.send": "paid",
  "lead.contact": "paid",
  "lead.draft": "paid",
  "lead.enrich": "paid",
  "lead.links": "paid",
  "lead.recheck": "paid",
  "rejection.changed": "paid",
  "sequence.step": "paid",
  "targeting.settle": "paid",
};
const web = sessionClient(app, mockGetSession);

let founder: Starter;

async function newStarter(): Promise<Starter> {
  return seedStarter(`${randomUUID()}@studio.example`);
}

async function seedOfAccount(data: Parameters<typeof seedOwned>[1] = {}): Promise<Product> {
  const product = await seedOwned(founder, data);
  await setCreator(product.organizationId, founder.id);

  return product;
}

async function start({ organizationId }: Product): Promise<void> {
  await repositories.organization.startBeta(organizationId, NOW);
}

async function seedStarted(data: Parameters<typeof seedOwned>[1] = {}): Promise<Product> {
  const product = await seedOfAccount(data);
  await start(product);

  return product;
}

async function findLast({ id: productId, organizationId }: Product): Promise<void> {
  await repositories.lead.upsertForPerson({
    accountLimit: LIMIT,
    campaignId: productId,
    organizationId,
    personKey: randomUUID(),
    productId,
    topScore: 80,
    topSignalId: null,
  });
}

async function reachLimit(product: Product): Promise<void> {
  await seedLeads(product, LIMIT - 1 - (await prisma.lead.count()), "ready");
  await findLast(product);
}

async function areMarked(products: readonly Product[]): Promise<boolean[]> {
  const rows = await Promise.all(
    products.map(({ organizationId: id }) =>
      prisma.organization.findUniqueOrThrow({ where: { id } }),
    ),
  );

  return rows.map(({ leadLimitReachedAt }) => leadLimitReachedAt !== null);
}

async function addMember({ organizationId }: Product): Promise<Starter> {
  const member = await newStarter();
  await prisma.organizationMember.create({
    data: { organizationId, role: "member", userId: member.id },
  });

  return member;
}

async function usageFor(user: Starter, { organizationId }: Product): Promise<Response> {
  return web(user, "GET", `/organizations/${organizationId}/lead-usage`);
}

async function readUsage(user: Starter, product: Product) {
  const response = await usageFor(user, product);
  expect(response.status).toBe(httpStatus.OK);

  return LeadUsageResponseSchema.parse(await response.json()).data;
}

beforeEach(async () => {
  stage.launchStage = "beta";
  await resetEngine();
  await deleteStarters();
  founder = await newStarter();
  installFetchRoutes();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await deleteStarters();
  await prisma.$disconnect();
});

describe("the leads of an account during the beta, on D1 (integration)", () => {
  it.each<[string, (product: Product) => Promise<void>]>([
    ["started in the beta", start],
    ["pay for a subscription", ({ organizationId }) => subscribePaying(organizationId)],
  ])(
    "end at 500 over two organizations that %s and a deleted one, however many jobs overlap",
    async (_case, open) => {
      const [deleted, first, second] = [
        await seedOfAccount(),
        await seedOfAccount(),
        await seedOfAccount(),
      ];
      await seedLeads(deleted, 300, "ready");
      await seedLeads(first, LIMIT - 305, "contacted");
      await prisma.organization.update({
        where: { id: deleted.organizationId },
        data: { deletedAt: NOW },
      });
      answerGrades();

      for (const product of [first, second]) {
        await open(product);
        const { query } = await subscribeProduct(phraseQuery(product, `late ${product.id}`), NOW);

        for (const job of ["a", "b", "c"]) {
          const signals = [1, 2, 3].map((number) =>
            newSignal(`${product.id} ${job} ${String(number)}`),
          );
          await storeSignals(query, signals, NOW);
        }
      }

      const jobs = sentJobs.splice(0);
      const grading = jobs.filter(({ type }) => type === "signals.grade");
      expect(grading).toHaveLength(6);

      await Promise.all(
        grading.map((job) => consumeEngineBatch(batchOf(delivery(randomUUID(), job)))),
      );

      const created = await prisma.lead.findMany({ where: { status: "new" } });
      const createdIds = created.map(({ id }) => id).toSorted();
      const looked = sentJobs.flatMap((job) => (job.type === "lead.enrich" ? [job.leadId] : []));
      const events = await prisma.leadEvent.findMany();
      const linked = await prisma.signalGrade.findMany({ where: { leadId: { not: null } } });

      await expect(prisma.lead.count()).resolves.toBe(LIMIT);
      expect(createdIds).toHaveLength(5);
      expect(looked.toSorted()).toEqual(createdIds);
      expect(events.map(({ leadId }) => leadId).toSorted()).toEqual(createdIds);
      expect(linked.map(({ leadId }) => leadId).toSorted()).toEqual(createdIds);
      await expect(areMarked([deleted, first, second])).resolves.toEqual([true, true, true]);
    },
    TEST_TIMEOUT_MS,
  );

  it("run no job that finds more once they are used up, and every other job", async () => {
    const product = await seedStarted();
    const jobs = await jobsOf(product);
    await reachLimit(product);

    await expect(deliverEach(jobs)).resolves.toEqual(JOBS_THAT_FIND_NO_LEADS);

    const finding = jobs.filter(({ type }) =>
      /^(?:accounts|campaign|customer|events|profile|query|searches|signals)\.|^targeting\.apply$/u.test(
        type,
      ),
    );
    expect(finding).toHaveLength(11);
    outcomes.clear();
    await consumeEngineBatch(batchOf(...finding.map((job) => delivery(job.type, job))));

    expect([...outcomes.values()]).toEqual(finding.map(() => "acknowledged"));
    expect(fetch).not.toHaveBeenCalled();
    await expect(prisma.providerUsage.count()).resolves.toBe(0);
  });

  it("stop the account's searches, but not one it shares with another account", async () => {
    const { poll, sources } = memorySource();
    const product = await seedStarted();
    const { query: own } = await subscribeProduct(phraseQuery(product, "own words"), NOW, sources);
    const shared = phraseQuery(product, "shared words");
    const { query } = await subscribeProduct(shared, NOW, sources);
    founder = await newStarter();
    const other = await seedStarted();
    await subscribeProduct({ ...shared, product: other }, NOW, sources);
    await seedLeads(product, LIMIT - 1, "ready");
    await findLast(product);
    sentJobs.length = 0;

    await dispatchDueQueries(NOW, sources);
    await expect(storedQuery(own)).resolves.toMatchObject({ status: "stopped" });
    await expect(storedQuery(query)).resolves.toMatchObject({ status: "active" });

    poll.mockResolvedValueOnce(pollResult([newSignal("a")]));
    sentJobs.splice(0, sentJobs.length, { type: "query.poll", queryId: query.id });
    await deliverQueryJobs(sources);
    await expect(gradeJobsOf(other)).resolves.toEqual([["a"]]);
    await expect(prisma.signalGrade.count({ where: { productId: product.id } })).resolves.toBe(0);
  });

  it("can still change their status once they are used up", async () => {
    const product = await seedStarted();
    await reachLimit(product);
    const [lead] = await prisma.lead.findMany({ where: { status: "ready" }, take: 1 });

    const response = await web(
      founder,
      "PUT",
      `/organizations/${product.organizationId}/leads/${lead?.id ?? ""}/status`,
      { status: "meeting" },
    );

    expect(response.status).toBe(httpStatus.OK);
    await expect(prisma.lead.count({ where: { status: "meeting" } })).resolves.toBe(1);
  });
});

describe("another organization of an account at the limit, on D1 (integration)", () => {
  it("starts no analysis, no ideal customer and no search", async () => {
    await reachLimit(await seedStarted());
    const described = { description: "Reminds late payers", offer: "" };
    const analyzed = await seedOfAccount({ onboardingStep: "website" });
    const profiled = await seedOfAccount({ ...described, onboardingStep: "profile" });
    const reviewed = await seedOfAccount({ onboardingStep: "review" });
    sentJobs.length = 0;

    for (const [{ organizationId }, path, body] of [
      [analyzed, "product/analysis", { website: "https://acme.example" }],
      [profiled, "product/customer", undefined],
    ] as const) {
      const response = await web(founder, "POST", `/organizations/${organizationId}/${path}`, body);
      expect(response.status, path).toBe(httpStatus.OK);
      expect(ProductAnalysisResponseSchema.parse(await response.json()).data).toEqual(REFUSED);
    }

    const { organizationId } = reviewed;
    const input = { ipAddress: "203.0.113.9", organizationId, user: founder };
    await expect(previewService.startBeta(input)).resolves.toEqual(REFUSED);
    await expect(previewService.startPreview(input)).resolves.toEqual(REFUSED);
    expect(sentJobs).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("runs no job that finds leads, even with a subscription of its own", async () => {
    await reachLimit(await seedStarted());
    const created = await web(founder, "POST", "/organizations", {
      name: "Second",
      slug: `${ORGANIZATION_SLUG_PREFIX}${randomUUID().slice(0, 8)}`,
    });
    expect(created.status).toBe(httpStatus.CREATED);
    const { id } = OrganizationResponseSchema.parse(await created.json()).data;
    await subscribePaying(id);

    const jobs = await jobsOf(await seedProductOf(id));

    await expect(deliverEach(jobs)).resolves.toEqual(JOBS_THAT_FIND_NO_LEADS);
  });
});

describe("the end of the lead limit, on D1 (integration)", () => {
  it("starts the searches again in the next five minutes, with the changes made in between", async () => {
    const product = await seedStarted({ keywords: ["late invoices"] });
    const { id: productId } = product;
    const waiting = await seedOfAccount({ onboardingStep: "review" });
    const empty = await seedOfAccount();
    await prisma.product.delete({ where: { id: empty.id } });
    const { query } = await subscribeProduct(phraseQuery(product, "old words"), NOW);
    await reachLimit(product);
    await dispatchDueQueries();
    const changedAt = product.updatedAt.toISOString();
    await consumeEngineBatch(
      batchOf(delivery("replan", { type: "searches.replan", productId, changedAt })),
    );
    sentJobs.length = 0;

    await runCron(cronExpressions.everyFiveMinutes);
    await expect(areMarked([product, waiting, empty])).resolves.toEqual([true, true, true]);
    await expect(storedQuery(query)).resolves.toMatchObject({ status: "stopped" });
    expect(sentJobs).toEqual([]);

    stage.launchStage = "paid";
    await runCron(cronExpressions.everyFiveMinutes);

    await expect(areMarked([product, waiting, empty])).resolves.toEqual([false, false, false]);
    await expect(storedQuery(query)).resolves.toMatchObject({ status: "active" });
    const restarted = sentJobs.filter(({ type }) => type !== "lead.enrich");
    expect(restarted).toHaveLength(2);
    expect(restarted).toEqual(
      expect.arrayContaining([
        { type: "query.poll", queryId: query.id },
        {
          type: "searches.replan",
          productId,
          campaignId: productId,
          changedAt: expect.any(String),
        },
      ]),
    );
  });
});

describe("PUT /api/e2e/organizations/:organizationId/lead-limit (integration)", () => {
  it("puts an account at the limit, where the seeded leads find no place, and does nothing when none applies", async () => {
    const product = await seedStarted();
    await seedLeads(product, LIMIT - 3, "ready");
    mockGetSession.mockResolvedValue(sessionFor(founder));
    const seed = async (fixture: "lead-limit" | "leads") =>
      app.request(`/api/e2e/organizations/${product.organizationId}/${fixture}`, {
        method: "PUT",
        headers: {
          [e2e.ORGANIZATION_FIXTURE_ACCESS_HEADER]: e2e.ORGANIZATION_FIXTURE_ACCESS_VALUE,
        },
      });

    stage.launchStage = "paid";
    await expect(seed("lead-limit")).resolves.toMatchObject({ status: httpStatus.OK });
    await expect(prisma.lead.count()).resolves.toBe(LIMIT - 3);

    stage.launchStage = "beta";
    await expect(seed("lead-limit")).resolves.toMatchObject({ status: httpStatus.OK });
    await expect(seed("leads")).resolves.toMatchObject({ status: httpStatus.OK });
    await expect(prisma.lead.count()).resolves.toBe(LIMIT);
    await expect(areMarked([product])).resolves.toEqual([true]);
  });
});

describe("GET /api/organizations/{organizationId}/lead-usage (integration)", () => {
  it("tells every member what the account has found and can find, also before the setup is finished", async () => {
    const waiting = await seedOfAccount({ onboardingStep: "review" });
    const started = await seedStarted();
    await seedLeads(started, 2, "rejected");
    const member = await addMember(waiting);

    await expect(readUsage(member, waiting)).resolves.toEqual({
      found: 2,
      license: null,
      limit: LIMIT,
    });
    await expect(readUsage(founder, started)).resolves.toEqual({
      found: 2,
      license: null,
      limit: LIMIT,
    });

    await seedLeads(started, LIMIT, "ready");
    await expect(readUsage(member, waiting)).resolves.toEqual({
      found: LIMIT + 2,
      license: null,
      limit: LIMIT,
    });

    stage.launchStage = "paid";
    await expect(readUsage(member, waiting)).resolves.toEqual({
      found: LIMIT + 2,
      license: null,
      limit: null,
    });
  });

  it("answers somebody outside the organization with not found, and a guest with unauthorized", async () => {
    const product = await seedStarted();
    const outside = await usageFor(await newStarter(), product);
    const guest = await app.request(`/api/organizations/${product.organizationId}/lead-usage`);

    expect(outside.status).toBe(httpStatus.NOT_FOUND);
    await expect(outside.json()).resolves.toMatchObject({ message: errors.NOT_FOUND });
    expect(guest.status).toBe(httpStatus.UNAUTHORIZED);
  });
});
