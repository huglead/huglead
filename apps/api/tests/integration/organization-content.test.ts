import { httpStatus, time } from "@huglead/shared/constants";
import type { NewsDto } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  failNextSend,
  sentJobs,
  settleBackgroundWork,
  sizeNextImage,
  stallNextShrink,
} from "../helpers/cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import { imageBytes } from "../helpers/image-bytes.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
  seedUser,
} from "../helpers/organization-roster.js";
import { answerImage, answerPage, clearPages } from "../helpers/pinned-pages.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession, mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

vi.mock("node:dns/promises", () => ({
  lookup: async (hostname: string) => [
    { address: hostname === "private.example" ? "10.0.0.8" : "93.184.216.34", family: 4 },
  ],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { engineConstants } = await import("../../src/engine/constants.js");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { deleteOldNews } = await import("../../src/engine/news/cleanup.js");
const { storageService } = await import("../../src/services/storage.service.js");
const { addCampaign, createProduct } = await import("../helpers/campaign-product.js");
const { resetEngine } = await import("../helpers/engine-source.js");

const web = sessionClient(app, mockGetSession);
const putObject = vi.spyOn(storageService, "putPublicObject");
const deleteObject = vi.spyOn(storageService, "deletePublicObject");

const FLAGS_URL = "https://eu.i.posthog.com/flags?v=2";
const NEWS_URL = "https://api.context.dev/v1/news/search";
const FLAG = "free-content";
const ON = { status: "on", isOn: true, connecting: "unavailable", accounts: [], draftCount: 0 };
const PRICE = 4_000;
const { cost, requestLifetimeMs, refreshMs, retentionMs } = engineConstants.contentNews;

let organization: OrganizationRoster;

function flagsFor(...userIds: string[]): void {
  routeFetch(FLAGS_URL, async (request) => {
    const enabled = userIds.includes(Object(await request.json()).distinct_id);
    return Response.json({ flags: { [FLAG]: { key: FLAG, enabled } } });
  });
}

async function get(user: SessionTestUser, path = ""): Promise<Response> {
  const response = await web(
    user,
    "GET",
    `/organizations/${organization.organizationId}/content${path}`,
  );
  await settleBackgroundWork();

  return response;
}

async function statusOf(user: SessionTestUser, path = ""): Promise<number> {
  return (await get(user, path)).status;
}

async function read(user: SessionTestUser, path = ""): Promise<unknown> {
  const response = await get(user, path);
  expect(response.status).toBe(httpStatus.OK);

  return Object(await response.json()).data;
}

async function visit(): Promise<NewsDto> {
  return Object(await read(organization.member, "/news"));
}

async function wait(): Promise<NewsDto> {
  return Object(await read(organization.member, "/news?waiting=true"));
}

async function runJobs(): Promise<unknown[]> {
  const jobs = sentJobs.splice(0).map((job) => delivery(randomUUID(), job));
  await consumeEngineBatch(batchOf(...jobs));
  await settleBackgroundWork();

  return jobs.map(({ id }) => outcomes.get(id));
}

async function visitAndFetch(): Promise<NewsDto> {
  await visit();
  await runJobs();

  return wait();
}

function pass(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

function found(name: string, changes: object = {}) {
  return {
    id: `article_${name}`,
    story_id: `story_${name}`,
    url: `https://ledger.example/${name}`,
    title: name,
    description: `What ${name} means`,
    language: "en",
    image_url: null,
    published_at: new Date(Date.now() - time.ONE_DAY).toISOString(),
    type: "editorial",
    source: { name: "The Ledger", domain: "ledger.example", direct: true },
    ...changes,
  };
}

function answerNews(...stories: object[]): Request[] {
  return answerFetch(NEWS_URL, () =>
    Response.json({ data: stories }, { headers: { "X-Credits-Used": "2" } }),
  );
}

function refuseNews(status: number, credits = "0"): Request[] {
  return answerFetch(NEWS_URL, () =>
    Response.json({ error_code: "INVENTED" }, { status, headers: { "X-Credits-Used": credits } }),
  );
}

async function costs(): Promise<number[]> {
  const rows = await prisma.providerUsage.findMany({ where: { operation: cost.operation } });
  return rows.map(({ costMicros }) => costMicros);
}

async function seedProduct(data: { description?: string; industry?: string } = {}) {
  return createProduct({
    organizationId: organization.organizationId,
    url: "https://orbit.example",
    name: "Orbit",
    competitors: [],
    ...data,
  });
}

function titlesOf({ stories }: NewsDto): string[] {
  return stories.map(({ title }) => title);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  putObject.mockReset().mockResolvedValue(undefined);
  deleteObject.mockReset().mockResolvedValue(undefined);
  installFetchRoutes();
  clearPages();
  env.POSTHOG_KEY = "phc_test";
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  env.FEATURE_FLAGS_ON = [];
  await resetEngine();
  await prisma.newsStory.deleteMany();
  organization = await seedPaidOrganization();
  flagsFor(organization.member.id);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("who has news and social posts (integration)", () => {
  it("is one member with the flag, not the owner next to them", async () => {
    const requests = answerNews();
    const { member, owner } = organization;

    await expect(read(member)).resolves.toEqual(ON);
    await expect(statusOf(member, "/news")).resolves.toBe(httpStatus.OK);
    await expect(read(owner)).resolves.toEqual({ status: "off" });
    await expect(statusOf(owner, "/news")).resolves.toBe(httpStatus.NOT_FOUND);
    expect(requests).toEqual([]);
  });

  it("is nobody outside the organization, whether their flag is on or off", async () => {
    const [on, off] = await Promise.all([seedUser(), seedUser()]);
    flagsFor(on.id);

    for (const stranger of [on, off]) {
      await expect(statusOf(stranger)).resolves.toBe(httpStatus.NOT_FOUND);
      await expect(statusOf(stranger, "/news")).resolves.toBe(httpStatus.NOT_FOUND);
    }
  });

  it("is nobody while PostHog can't be asked, and nothing is fetched", async () => {
    const requests = answerNews(found("a"));
    await seedProduct({ industry: "Fintech" });
    routeFetch(FLAGS_URL, async () => Promise.reject(new TypeError("fetch failed")));

    await expect(read(organization.member)).resolves.toEqual({ status: "off" });
    await expect(statusOf(organization.member, "/news")).resolves.toBe(httpStatus.NOT_FOUND);
    expect(sentJobs).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("is nobody without a plan", async () => {
    await endPlan(organization);

    await expect(statusOf(organization.member, "/news")).resolves.toBe(httpStatus.PAYMENT_REQUIRED);
  });
});

describe("the news of an organization (integration)", () => {
  it("is searched on the first visit, once for two visitors, and shown when it is there", async () => {
    const product = await seedProduct({ industry: "Fintech" });
    await addCampaign(product, {
      icp: "Studio owners",
      keywords: ["late payments"],
      targetIndustries: ["Design"],
    });
    const requests = answerNews(found("a"), found("b", { type: "press_release" }), found("c"));

    const readSettings = vi.spyOn(repositories.contentSettings, "findByOrganizationId");
    readSettings.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const visits = await Promise.all([visit(), visit()]);
    expect(visits.map(({ status }) => status)).toEqual(["searching", "searching"]);
    expect(sentJobs).toEqual([
      {
        type: "content.news",
        organizationId: organization.organizationId,
        requestedAt: expect.any(String),
        userId: organization.member.id,
      },
    ]);
    await expect(wait()).resolves.toEqual({ status: "searching", stories: [] });
    await expect(runJobs()).resolves.toEqual(["acknowledged"]);

    await expect(wait()).resolves.toEqual({
      status: "ready",
      stories: ["a", "c"].map((name) => ({
        id: expect.any(String),
        isPhotoPending: false,
        photoUrl: null,
        publishedAt: found(name).published_at,
        publisher: "The Ledger",
        summary: `What ${name} means`,
        title: name,
      })),
    });
    const bodies = await Promise.all(requests.map(async (request) => request.json()));
    const filterBy = {
      articleLanguage: ["en"],
      date: { from: Date.now() - time.ONE_WEEK, to: Date.now() },
    };
    expect(new Set(bodies)).toEqual(
      new Set(
        ["Fintech", "Studio owners Design", "late payments"].map((query) => ({
          filterBy,
          limit: 20,
          searchBy: { type: "natural_language", query },
        })),
      ),
    );
    await expect(costs()).resolves.toEqual([PRICE, PRICE, PRICE]);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("stays for eight hours, then is searched again while the old stories stay", async () => {
    await seedProduct({ industry: "Fintech" });
    answerNews(found("old"));
    await visitAndFetch();

    pass(refreshMs - 1);
    await expect(visit()).resolves.toMatchObject({ status: "ready", stories: [{ title: "old" }] });
    expect(sentJobs).toEqual([]);

    pass(1);
    answerNews(found("new"), found("old"));
    await expect(visit()).resolves.toMatchObject({
      status: "searching",
      stories: [{ title: "old" }],
    });
    await runJobs();
    expect(titlesOf(await wait())).toEqual(["new", "old"]);
  });

  it("is searched three times a day at most", async () => {
    await seedProduct({ industry: "Fintech" });
    const requests = refuseNews(httpStatus.BAD_GATEWAY, "2");

    for (let round = 0; round < 4; round += 1) {
      await expect(visitAndFetch()).resolves.toEqual({ status: "failed", stories: [] });
    }

    expect(requests).toHaveLength(3);
    pass(time.ONE_DAY);
    await visitAndFetch();
    expect(requests).toHaveLength(4);
  });

  it("gives the place of a search that cost nothing back", async () => {
    await seedProduct({ industry: "Fintech" });
    const requests = refuseNews(httpStatus.TOO_MANY_REQUESTS);

    for (let round = 0; round < 4; round += 1) {
      await visitAndFetch();
    }

    expect(requests).toHaveLength(4);
    expect(mockReportError).toHaveBeenCalledTimes(4);
  });

  it("shows the old stories when a search fails, and what came when only one question fails", async () => {
    const product = await seedProduct({ industry: "Fintech" });
    answerNews(found("old"));
    await visitAndFetch();

    pass(refreshMs);
    refuseNews(httpStatus.BAD_GATEWAY);
    await expect(visitAndFetch()).resolves.toMatchObject({
      status: "ready",
      stories: [{ title: "old" }],
    });

    await addCampaign(product, { icp: "Studio owners" });
    routeFetch(NEWS_URL, async (request) =>
      (await request.text()).includes("Fintech")
        ? Response.json({}, { status: httpStatus.BAD_GATEWAY })
        : Response.json({ data: [found("new")] }),
    );
    expect(titlesOf(await visitAndFetch())).toEqual(["new"]);
  });

  it("is searched for no more than the monthly amount", async () => {
    const { id: productId } = await seedProduct({ industry: "Fintech" });
    const requests = answerNews(found("a"));
    await prisma.providerUsage.create({
      data: {
        costMicros: cost.monthlyMaxMicros,
        operation: cost.operation,
        productId,
        provider: "context_dev",
        units: 1,
      },
    });

    await expect(visitAndFetch()).resolves.toEqual({ status: "failed", stories: [] });
    expect(requests).toEqual([]);
  });

  it("reports an empty balance and a missing key once, not as errors", async () => {
    await seedProduct({ industry: "Fintech" });
    refuseNews(httpStatus.PAYMENT_REQUIRED);
    await visitAndFetch();
    env.CONTEXT_DEV_API_KEY = undefined;
    await visitAndFetch();
    await expect(visitAndFetch()).resolves.toEqual({ status: "failed", stories: [] });

    expect(mockReportError).not.toHaveBeenCalled();
    expect(mockReportMessage).toHaveBeenCalledTimes(2);
  });

  it("says when nothing was found, and when there is nothing to search with", async () => {
    await expect(visit()).resolves.toEqual({ status: "unknown_market", stories: [] });
    await seedProduct();
    await expect(visit()).resolves.toEqual({ status: "unknown_market", stories: [] });
    expect(sentJobs).toEqual([]);

    await prisma.product.updateMany({
      where: { organizationId: organization.organizationId },
      data: { industry: "Fintech" },
    });
    answerNews();
    await expect(visitAndFetch()).resolves.toEqual({ status: "ready", stories: [] });
    await expect(visit()).resolves.toEqual({ status: "ready", stories: [] });
  });

  it("asks nobody when the flag, the switch or the profile went away before the search", async () => {
    const product = await seedProduct({ industry: "Fintech" });
    const requests = answerNews(found("a"));
    const { organizationId } = organization;

    await visit();
    flagsFor();
    pass(time.ONE_MINUTE);
    await runJobs();
    flagsFor(organization.member.id);
    pass(time.ONE_MINUTE);
    await expect(wait()).resolves.toEqual({ status: "failed", stories: [] });

    await visit();
    await prisma.product.update({ where: { id: product.id }, data: { industry: null } });
    await runJobs();
    await prisma.product.update({ where: { id: product.id }, data: { industry: "Fintech" } });

    await visit();
    await prisma.contentSettings.update({ where: { organizationId }, data: { isOn: false } });
    await runJobs();
    await visit();

    expect(sentJobs).toEqual([]);
    expect(requests).toEqual([]);
    await expect(read(organization.member)).resolves.toEqual({ ...ON, isOn: false });
  });

  it("fails when the search never ends, and a job that comes late does nothing", async () => {
    await seedProduct({ industry: "Fintech" });
    const requests = answerNews(found("a"));
    await visit();
    const [late] = sentJobs.splice(0);

    pass(requestLifetimeMs);
    await expect(wait()).resolves.toEqual({ status: "failed", stories: [] });
    await expect(visit()).resolves.toMatchObject({ status: "searching" });
    await runJobs();
    sentJobs.push(...(late === undefined ? [] : [late, late]));
    await runJobs();

    expect(requests).toHaveLength(1);
  });

  it("can be tried again when the queue took no job or the search broke", async () => {
    await seedProduct({ industry: "Fintech" });
    failNextSend(new Error("The queue is down"));
    await expect(statusOf(organization.member, "/news")).resolves.toBe(
      httpStatus.INTERNAL_SERVER_ERROR,
    );
    await expect(wait()).resolves.toEqual({ status: "failed", stories: [] });

    await visit();
    vi.spyOn(repositories.providerUsage, "reserveOrganizationCost").mockRejectedValueOnce(
      new Error("D1 is down"),
    );
    answerNews(found("a"));
    await expect(runJobs()).resolves.toEqual([{ retryAfterSeconds: 30 }]);
    await expect(wait()).resolves.toEqual({ status: "failed", stories: [] });
    await expect(visitAndFetch()).resolves.toMatchObject({ status: "ready" });
  });
});

describe("the photos of the news (integration)", () => {
  const PHOTO = "https://photos.example/a.jpg";

  function keys(): string[] {
    return putObject.mock.calls.map(([key]) => key);
  }

  beforeEach(async () => {
    await seedProduct({ industry: "Fintech" });
  });

  it("come after the stories, from Huglead's own bucket, and are fetched once", async () => {
    const photo = answerImage(PHOTO);
    const during: NewsDto[] = [];
    putObject.mockImplementation(async () => {
      during.push(await wait());
    });
    answerNews(found("a", { image_url: PHOTO }));

    const { stories } = await visitAndFetch();
    expect(during).toMatchObject([
      { status: "ready", stories: [{ isPhotoPending: true, photoUrl: null, title: "a" }] },
    ]);
    const [key = ""] = keys();
    expect(key).toMatch(new RegExp(`^content/${organization.organizationId}/[\\w-]+\\.webp$`));
    expect(stories).toMatchObject([{ isPhotoPending: false, photoUrl: `${env.CDN_URL}/${key}` }]);

    pass(refreshMs);
    await expect(visitAndFetch()).resolves.toMatchObject({ stories });
    expect(photo).toHaveLength(1);
  });

  it("are left out when the address isn't public, isn't https or holds no usable picture", async () => {
    const tooLarge = Buffer.concat([imageBytes("image/jpeg"), Buffer.alloc(3 * 1024 * 1024)]);
    const inside = answerImage("https://private.example/a.jpg");
    const insecure = answerImage("https://photos.example/insecure.jpg");
    answerPage("https://photos.example/page", () => new Response("<html></html>"));
    answerPage("https://photos.example/large.jpg", () => new Response(tooLarge));
    const addresses = [
      "https://private.example/a.jpg",
      "http://photos.example/insecure.jpg",
      "https://photos.example/page",
      "https://photos.example/large.jpg",
      "https://photos.example/gone.jpg",
    ];
    answerNews(...addresses.map((image_url, index) => found(String(index), { image_url })));

    const { status, stories } = await visitAndFetch();
    expect(status).toBe("ready");
    expect(stories).toHaveLength(addresses.length);
    expect(
      stories.every(({ isPhotoPending, photoUrl }) => photoUrl === null && !isPhotoPending),
    ).toBe(true);
    expect([...inside, ...insecure, ...keys()]).toEqual([]);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each([
    { photos: 0, width: 639 },
    { photos: 1, width: 640 },
  ])("are $photos for a picture of $width pixels", async ({ photos, width }) => {
    answerImage(PHOTO);
    answerNews(found("a", { image_url: PHOTO }));
    sizeNextImage(width);

    await visitAndFetch();
    expect(keys()).toHaveLength(photos);
  });

  it("are left out with a report when the bucket takes nothing", async () => {
    answerImage(PHOTO);
    answerNews(found("a", { image_url: PHOTO }));
    putObject.mockRejectedValue(new Error("Storage is down"));

    await expect(visitAndFetch()).resolves.toMatchObject({
      status: "ready",
      stories: [{ isPhotoPending: false, photoUrl: null }],
    });
    expect(mockReportError).toHaveBeenCalledOnce();
  });

  it("are left out one by one when a picture isn't shrunk in time", async () => {
    const { timeoutMs } = engineConstants.pictures;
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const shortened = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => timeout(ms === timeoutMs ? 300 : ms));
    const addresses = Array.from(
      { length: 5 },
      (_, i) => `https://photos.example/${String(i)}.jpg`,
    );
    addresses.forEach((address) => answerImage(address));
    answerNews(...addresses.map((image_url, index) => found(String(index), { image_url })));
    stallNextShrink();

    const { stories } = await visitAndFetch();
    shortened.mockRestore();
    expect(stories.filter(({ photoUrl }) => photoUrl !== null)).toHaveLength(4);
    expect(stories.some(({ isPhotoPending }) => isPhotoPending)).toBe(false);
    expect(mockReportError).toHaveBeenCalledOnce();
  });

  it("go with their stories after two weeks, and a story stays while its photo does", async () => {
    answerImage(PHOTO);
    answerNews(found("a", { image_url: PHOTO }), found("b"));
    await visitAndFetch();

    pass(retentionMs);
    await deleteOldNews();
    await expect(prisma.newsStory.count()).resolves.toBe(2);

    pass(1);
    deleteObject.mockRejectedValueOnce(new Error("Storage is down"));
    await deleteOldNews();
    await expect(prisma.newsStory.findMany()).resolves.toMatchObject([{ title: "a" }]);
    expect(mockReportError).toHaveBeenCalledOnce();

    await deleteOldNews();
    await expect(prisma.newsStory.count()).resolves.toBe(0);
    expect(deleteObject.mock.calls).toEqual([...keys(), ...keys()].map((key) => [key]));
  });

  it("are cleaned up in batches, until a whole batch fails", async () => {
    const { organizationId } = organization;
    const data = Array.from({ length: 51 }, (_, rank) => ({
      fetchedAt: new Date(Date.now() - 2 * retentionMs),
      organizationId,
      photoKey: `content/${organizationId}/${String(rank)}.webp`,
      publishedAt: new Date(),
      publisher: "The Ledger",
      rank,
      summary: "",
      title: String(rank),
      url: `https://ledger.example/${String(rank)}`,
      vendorStoryId: String(rank),
    }));
    await prisma.newsStory.createMany({ data });

    deleteObject.mockRejectedValue(new Error("Storage is down"));
    await deleteOldNews();
    expect(deleteObject).toHaveBeenCalledTimes(50);

    deleteObject.mockResolvedValue(undefined);
    await deleteOldNews();
    await expect(prisma.newsStory.count()).resolves.toBe(0);
  });
});
