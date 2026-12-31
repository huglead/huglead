import { prisma, repositories } from "@huglead/db";
import { errors, httpStatus, productLimits, time } from "@huglead/shared/constants";
import {
  type CompanyDetailsAnswerDto,
  type CompanyDetailsDto,
  CompanyDetailsResponseSchema,
  type CompanyLogoAnswerDto,
  CompanyLogoResponseSchema,
  type CompanySearchDto,
  CompanySearchResponseSchema,
  ErrorResponseSchema,
  type KeywordSuggestionsDto,
  KeywordSuggestionsResponseSchema,
} from "@huglead/shared/dtos";
import { externalImageSrc } from "@huglead/shared/utils";
import fc from "fast-check";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { findCampaignProduct } from "../../src/engine/campaign-product.js";
import { countForToday } from "../../src/engine/preview/daily-counts.js";
import * as claims from "../../src/lib/claims.js";
import { changeProduct, createProduct, type ProductData } from "../helpers/campaign-product.js";
import {
  durableObjectCalls,
  respondWith,
  sentJobs,
  settleBackgroundWork,
} from "../helpers/cloudflare-workers.js";
import { captureConsoleLines, loggedLines } from "../helpers/console-lines.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { answerModel, BRAND_URL, modelInput } from "../helpers/engine-profile.js";
import { resetEngine } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import { queueIsFull } from "../helpers/linkedin-answers.js";
import { completion } from "../helpers/openrouter.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
  seedUser,
} from "../helpers/organization-roster.js";
import { costRows } from "../helpers/preview.js";
import { sessionFor, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession, mockReportError, mockReportMessage } = vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-dev-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
  process.env.SOCIALDATA_API_KEY = "socialdata-test-key";
  process.env.TREG_TOKEN = "treg-test-key";

  return {
    mockGetSession: vi.fn<() => Promise<unknown>>(),
    mockReportError: vi.fn(),
    mockReportMessage: vi.fn(),
  };
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("paid"));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));
vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { previewConstants } = await import("../../src/engine/preview/constants.js");

const SEARCH_OPERATION = "harvestapi.linkedin.company.search";
const IDEAS_OPERATION = "profile.keyword_ideas";
const SEARCH_MICROS = 4000;
const SETUP_CAP_MICROS = 300_000;
const LIMIT_REACHED = { reason: "limit_reached", status: "refused" };
const NOT_ALLOWED = { reason: "not_allowed", status: "refused" };
const NOT_READY = { reason: "not_ready", status: "refused" };
const UNAVAILABLE = { reason: "unavailable", status: "refused" };
const RAW_VENDOR_TEXT = "upstream says: token abc";

const acme = {
  universalName: "acme-studio",
  name: "Acme Studio",
  linkedinUrl: "https://www.linkedin.com/company/Acme-Studio/",
  industry: "Design Services",
  location: { linkedinText: "Berlin, Germany" },
  followers: "2K followers",
  summary: "We draw logos.",
  logo: "https://media.licdn.com/dms/image/v2/acme/logo.png?e=1&t=a",
};
const acmeMatch = {
  name: "Acme Studio",
  linkedinUrl: "https://linkedin.com/company/acme-studio",
  description: "We draw logos.",
  logoUrl: "https://media.licdn.com/dms/image/v2/acme/logo.png?e=1&t=a",
};
const NO_DETAILS: CompanyDetailsDto = {
  domain: null,
  linkedinUrl: null,
  logoUrl: null,
  xHandle: null,
};

type ProductColumns = Partial<ProductData>;

interface Asker extends Pick<OrganizationRoster, "organizationId"> {
  ipAddress?: string;
  user: SessionTestUser | null;
}

let addressCount = 0;
let ipAddress: string;
let organization: OrganizationRoster;
let productId: string;
let owner: Asker;

async function request(
  { organizationId, user, ...asker }: Asker,
  method: string,
  path: string,
  body?: object,
): Promise<Response> {
  mockGetSession.mockResolvedValue(user === null ? null : sessionFor(user));

  return app.request(`/api/organizations/${organizationId}/${path}`, {
    method,
    headers: {
      "cf-connecting-ip": asker.ipAddress ?? ipAddress,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function sendSearch(asker: Asker, query = "acme"): Promise<Response> {
  return request(asker, "GET", `companies?${new URLSearchParams({ query }).toString()}`);
}

async function sendSuggest(asker: Asker): Promise<Response> {
  return request(asker, "POST", "product/keyword-suggestions");
}

async function search(query = "acme", asker = owner): Promise<CompanySearchDto> {
  const res = await sendSearch(asker, query);
  expect(res.status).toBe(httpStatus.OK);
  return CompanySearchResponseSchema.parse(await res.json()).data;
}

async function sendFindDetails(company: Record<string, string>, asker: Asker): Promise<Response> {
  return request(asker, "GET", `companies/details?${new URLSearchParams(company).toString()}`);
}

async function findDetails(
  company: Record<string, string>,
  asker = owner,
): Promise<CompanyDetailsAnswerDto> {
  const res = await sendFindDetails(company, asker);
  expect(res.status).toBe(httpStatus.OK);
  return CompanyDetailsResponseSchema.parse(await res.json()).data;
}

async function sendFindLogo(company: Record<string, string>, asker: Asker): Promise<Response> {
  return request(asker, "GET", `companies/logo?${new URLSearchParams(company).toString()}`);
}

async function findLogo(
  company: Record<string, string>,
  asker = owner,
): Promise<CompanyLogoAnswerDto> {
  const res = await sendFindLogo(company, asker);
  expect(res.status).toBe(httpStatus.OK);
  return CompanyLogoResponseSchema.parse(await res.json()).data;
}

async function suggest(asker = owner): Promise<KeywordSuggestionsDto> {
  const res = await sendSuggest(asker);
  expect(res.status).toBe(httpStatus.OK);
  return KeywordSuggestionsResponseSchema.parse(await res.json()).data;
}

function searchUrl(query: string): string {
  const url = new URL(`https://treg.to/call/${SEARCH_OPERATION}`);
  url.search = new URLSearchParams({ search: query, page: "1" }).toString();
  return url.href;
}

function foundCompanies(answer: unknown = { elements: [acme] }): Response {
  return Response.json(answer, { headers: { "X-Treg-Cost-Micro": String(SEARCH_MICROS) } });
}

function answerSearch(query: string, answer?: unknown): Request[] {
  return answerFetch(searchUrl(query), () =>
    answer instanceof Response ? answer.clone() : foundCompanies(answer),
  );
}

function answerBrand(brand: object | null, partial = false): Request[] {
  return answerFetch(BRAND_URL, () =>
    Response.json({ brand, partial }, { headers: { "X-Credits-Used": "10" } }),
  );
}

function namesOf(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `rival ${String(index)}`);
}

function vendorDown(): Response {
  return new Response(RAW_VENDOR_TEXT, { status: httpStatus.BAD_GATEWAY });
}

function cheapIdeas(...suggestions: string[]): Response {
  return completion({ suggestions }, { cost: 0.001, total_tokens: 900 });
}

function answerIdeas(...suggestions: string[]): Request[] {
  return answerModel({}, {}, { ideas: cheapIdeas(...suggestions) });
}

async function seedProductOf(
  { organizationId }: Pick<OrganizationRoster, "organizationId">,
  columns: ProductColumns = {},
): Promise<string> {
  const { id } = await createProduct({
    organizationId,
    url: "https://acme.example",
    name: "Acme",
    description: "Reminds late payers",
    offer: "Chases invoices",
    icp: "Small studios",
    competitors: [],
    painPoints: ["clients pay late"],
    exclusions: [],
    keywords: ["late invoices"],
    keywordSuggestions: ["unpaid work"],
    onboardingStep: "goals",
    status: "ready",
    ...columns,
  });

  return id;
}

async function changeStored(data: Partial<ProductData>): Promise<void> {
  await changeProduct(productId, data);
}

async function stored() {
  return findCampaignProduct(productId);
}

async function endSubscription({ organizationId }: OrganizationRoster): Promise<void> {
  await prisma.organizationSubscription.deleteMany({ where: { organizationId } });
}

async function seedAnotherOwner(): Promise<Asker> {
  const other = await seedPaidOrganization();
  await endSubscription(other);
  await seedProductOf(other);
  return { organizationId: other.organizationId, user: other.owner };
}

async function subscribe(): Promise<void> {
  const { organizationId } = organization;
  await prisma.organizationSubscription.create({
    data: {
      organizationId,
      plan: "organization",
      status: "active",
      paddleSubscriptionId: `sub_setup_${randomUUID()}`,
    },
  });
}

async function spend(operation: string, costMicros: number): Promise<void> {
  await repositories.providerUsage.create({
    provider: "treg",
    operation,
    units: 1,
    costMicros,
    productId,
  });
}

async function spentInSetup(): Promise<number> {
  const rows = await costRows(productId);
  return rows.reduce((sum, { costMicros }) => sum + costMicros, 0);
}

function reportedErrors(): string {
  return mockReportError.mock.calls
    .map(([err, options]) => `${String(err)} ${JSON.stringify(options)}`)
    .join("\n");
}

function countCalls(): number {
  return durableObjectCalls.filter(({ namespace }) => namespace === "RATE_LIMITER").length;
}

beforeEach(async () => {
  addressCount += 1;
  ipAddress = `203.0.113.${String(addressCount)}`;
  mockReportError.mockReset();
  mockReportMessage.mockReset();
  installFetchRoutes();
  await resetEngine();
  organization = await seedPaidOrganization();
  await endSubscription(organization);
  productId = await seedProductOf(organization);
  owner = { organizationId: organization.organizationId, user: organization.owner };
  durableObjectCalls.length = 0;
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("GET /api/organizations/{organizationId}/companies (integration)", () => {
  it("finds companies once, and answers everyone after that from the cache", async () => {
    const vendor = answerSearch("acme studio");
    const found = { companies: [acmeMatch], status: "found" };

    await expect(search("Acme Studio")).resolves.toEqual(found);

    expect(vendor).toHaveLength(1);
    expect(vendor[0]?.headers.get("x-treg-route-max-cost")).toBe("0.004");
    expect(vendor[0]?.headers.get("idempotency-key")).not.toMatch(/acme/i);
    await expect(costRows(productId)).resolves.toEqual([
      { costMicros: SEARCH_MICROS, operation: `setup:${SEARCH_OPERATION}`, units: 1 },
    ]);

    const counted = countCalls();
    await expect(search("  ACME \t studio ")).resolves.toEqual(found);
    await expect(search("acme studio", await seedAnotherOwner())).resolves.toEqual(found);
    expect(vendor).toHaveLength(1);
    expect(countCalls()).toBe(counted);
    await expect(spentInSetup()).resolves.toBe(SEARCH_MICROS);
  });

  it("keeps nothing about who searched in the cache", async () => {
    answerSearch("acme");
    const claim = vi.spyOn(claims, "claimOnce");

    await search();

    expect(claim).toHaveBeenCalledExactlyOnceWith(
      `onboarding:company-matches:${createHash("sha256").update("acme").digest("hex")}`,
      time.ONE_WEEK,
      JSON.stringify([acmeMatch]),
    );
  });

  it("lists only clean companies that can be saved as competitors, each once", async () => {
    const entries = [
      {
        ...acme,
        name: "Acme\u202E\n Studio https://evil.example",
        summary: `Logos\u202E\n for cafes, see https://evil.example ${"and shops ".repeat(40)}`,
      },
      { ...acme, name: "Acme again" },
      { universalName: "Bare_One", name: "Bare" },
      { universalName: "school", name: "School", linkedinUrl: "https://linkedin.com/school/x" },
      { universalName: "person", name: "Person", linkedinUrl: "https://linkedin.com/in/x" },
      { universalName: "evil", name: "Evil", linkedinUrl: "https://linkedin.com.evil.example/c" },
      { universalName: "../in/robin", name: "Escaped" },
      { universalName: "unnamed" },
      { universalName: "blank", name: "\u200B" },
      { name: "No universal name" },
      "not a company",
      ...namesOf(9).map((name) => ({
        universalName: name.replace(" ", "-"),
        name: name.repeat(40),
        industries: 7,
        location: "Berlin",
        logo: { url: "https://media.licdn.com/logo.png" },
        summary: ["Rivals"],
      })),
    ];
    answerSearch("acme", { elements: entries });

    const outcome = await search();

    const companies = outcome.status === "found" ? outcome.companies : [];
    expect(companies).toEqual([
      {
        ...acmeMatch,
        description: expect.stringMatching(/^Logos for cafes, see and shops .{0,170}$/),
      },
      {
        name: "Bare",
        linkedinUrl: "https://linkedin.com/company/bare_one",
        description: null,
        logoUrl: null,
      },
      ...namesOf(6).map((name) => ({
        name: name.repeat(40).slice(0, productLimits.name.MAX_LENGTH).trimEnd(),
        linkedinUrl: `https://linkedin.com/company/${name.replace(" ", "-")}`,
        description: null,
        logoUrl: null,
      })),
    ]);

    const competitors = companies
      .slice(0, productLimits.competitors.MAX_ITEMS)
      .map(({ linkedinUrl, name }) => ({
        domain: null,
        linkedinUrl,
        logoUrl: null,
        name,
        xHandle: null,
      }));
    const saved = await request(owner, "PATCH", "product", { competitors });
    expect(saved.status).toBe(httpStatus.OK);
    await expect(stored()).resolves.toMatchObject({ competitors });
  });

  it.each<[string, object, string | null]>([
    ["one industry", { industry: "Design" }, "Design · Berlin, Germany"],
    ["a list of industries", { industries: ["Design", "Art"] }, "Design, Art · Berlin, Germany"],
    ["no industry", {}, "Berlin, Germany"],
    ["nothing at all", { location: null }, null],
  ])("describes a company without a summary by %s", async (_case, facts, description) => {
    const { industry: _industry, summary: _summary, ...company } = acme;
    answerSearch("acme", { elements: [{ ...company, ...facts }] });

    await expect(search()).resolves.toMatchObject({ companies: [{ description }] });
  });

  it.each([
    "http://media.licdn.com/logo.png",
    "https://media.licdn.com.evil.example/logo.png",
    "https://evil.example/logo.png",
    "https://user:pass@media.licdn.com/logo.png",
    "javascript:alert(1)",
    "logo.png",
    "",
  ])("lists a company without the logo at %j", async (logo) => {
    answerSearch("acme", { elements: [{ ...acme, logo }] });

    await expect(search()).resolves.toEqual({
      companies: [{ ...acmeMatch, logoUrl: null }],
      status: "found",
    });
  });

  it.each(["", "ac", " a c ", "a-!?-c", "a".repeat(81)])(
    "refuses the name %j without counting or asking anything",
    async (query) => {
      const res = await sendSearch(owner, query);

      expect(res.status).toBe(httpStatus.BAD_REQUEST);
      expect(durableObjectCalls).toEqual([]);
      await expect(costRows(productId)).resolves.toEqual([]);
    },
  );

  it.each<[string, unknown, number]>([
    ["a company for a week", { elements: [acme] }, time.ONE_WEEK],
    ["an empty list for a day", { elements: [] }, time.ONE_DAY],
    [
      "a list without a usable company for a day",
      { elements: [{ universalName: "x" }] },
      time.ONE_DAY,
    ],
    [
      "a name nobody has for a day",
      Response.json({}, { headers: { "X-Treg-Result-State": "empty", "X-Treg-Cost-Micro": "0" } }),
      time.ONE_DAY,
    ],
  ])("remembers %s", async (_case, answer, lifetimeMs) => {
    const vendor = answerSearch("acme", answer);
    const start = Date.now();
    vi.useFakeTimers({ now: start, toFake: ["Date"] });
    const outcome = await search();
    expect(outcome.status).toBe("found");

    vi.setSystemTime(start + lifetimeMs - time.ONE_MINUTE);
    await expect(search()).resolves.toEqual(outcome);
    expect(vendor).toHaveLength(1);

    vi.setSystemTime(start + lifetimeMs + time.ONE_MINUTE);
    await expect(search()).resolves.toEqual(outcome);
    expect(vendor).toHaveLength(2);
  });

  it.each(["not JSON", '{"companies":[]}', '[{"name":"Acme"}]'])(
    "searches again over the unusable cache value %s, and replaces it",
    async (value) => {
      const vendor = answerSearch("acme");
      const key = createHash("sha256").update("acme").digest("hex");
      await claims.claimOnce(`onboarding:company-matches:${key}`, time.ONE_WEEK, value);

      await expect(search()).resolves.toMatchObject({ companies: [acmeMatch] });
      await expect(search()).resolves.toMatchObject({ companies: [acmeMatch] });

      expect(vendor).toHaveLength(1);
      expect(mockReportError).not.toHaveBeenCalled();
    },
  );

  it("still answers, and still counts, while the cache is down", async () => {
    const vendor = answerSearch("acme");
    respondWith("CLAIMS", "*", async () => {
      throw new Error("claims unavailable");
    });
    const outcomes: CompanySearchDto[] = [];

    for (let count = 0; count < 42; count += 1) {
      outcomes.push(await search());
    }

    expect(outcomes.slice(0, 40)).toEqual(
      outcomes.slice(0, 40).map(() => ({ companies: [acmeMatch], status: "found" })),
    );
    expect(outcomes.slice(40)).toEqual([LIMIT_REACHED, LIMIT_REACHED]);
    expect(vendor).toHaveLength(40);
    expect(mockReportError).toHaveBeenCalledWith(expect.any(Error), {
      extra: { phase: "company_search_cache" },
    });
  });

  it("asks for at most forty names a day for one person, however many at once", async () => {
    const names = namesOf(46);
    const vendor = names.map((name) => answerSearch(name));
    const again = await seedAnotherOwner();
    const [mailbox = ""] = organization.owner.email.split("@");
    const sameMailbox = {
      ...again,
      ipAddress: "198.51.100.200",
      user: { id: randomUUID(), email: `${mailbox}+two@example.com` },
    };
    await prisma.user.create({
      data: { ...sameMailbox.user, name: "Roster User", emailVerified: true },
    });
    await prisma.organizationMember.updateMany({
      where: { organizationId: again.organizationId, role: "owner" },
      data: { userId: sameMailbox.user.id },
    });

    const outcomes = await Promise.all(names.map(async (name) => search(name)));

    const refusals = outcomes.filter(({ status }) => status === "refused");
    expect(vendor.flat()).toHaveLength(40);
    expect(refusals).toEqual(Array.from({ length: 6 }, () => LIMIT_REACHED));

    answerSearch("one more");
    await expect(search("one more", sameMailbox)).resolves.toEqual(LIMIT_REACHED);
    await prisma.user.delete({ where: { id: sameMailbox.user.id } });
  });

  it("asks for at most 120 names a day from one network, at the cost of nobody else", async () => {
    const strangers = Array.from({ length: 119 }, async () =>
      countForToday("companySearch", {
        ipAddress,
        user: { email: `${randomUUID()}@studio.example`, id: randomUUID() },
      }),
    );
    expect(await Promise.all(strangers)).not.toContain(null);
    const names = namesOf(42);
    names.forEach((name) => answerSearch(name));

    await expect(search("rival 0")).resolves.toMatchObject({ status: "found" });

    for (let count = 0; count < 41; count += 1) {
      await expect(search("rival 1")).resolves.toEqual(LIMIT_REACHED);
    }

    const elsewhere = { ...owner, ipAddress: "198.51.100.201" };
    await expect(search("rival 1", elsewhere)).resolves.toMatchObject({ status: "found" });
  });

  it("asks nothing when a limit cannot be read, and gives the other places back", async () => {
    const vendor = answerSearch("acme");
    const places = new Map<string, number>();
    respondWith("RATE_LIMITER", "*", async ({ action, name }) => {
      if (name.includes(":network:")) {
        throw new Error("limits unavailable");
      }

      const totalHits = (places.get(name) ?? 0) + (action === "window-release" ? -1 : 1);
      places.set(name, totalHits);
      return { resetAt: Date.now(), totalHits };
    });

    const res = await sendSearch(owner);

    expect(res.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    expect(vendor).toEqual([]);
    expect([...places.values()]).toEqual([0, 0]);
  });

  it.each<[string, object, () => Promise<unknown>, () => Promise<unknown>]>([
    [
      "the money of the day is gone",
      LIMIT_REACHED,
      async () => spend("preview:posts", previewConstants.dayBudgetMicros),
      async () => prisma.providerUsage.deleteMany(),
    ],
    [
      "the money of the product is gone",
      LIMIT_REACHED,
      async () => spend("setup:posts", SETUP_CAP_MICROS - SEARCH_MICROS + 1),
      async () => prisma.providerUsage.deleteMany(),
    ],
    [
      "the key is missing",
      UNAVAILABLE,
      async () => {
        env.TREG_TOKEN = undefined;
      },
      async () => {
        env.TREG_TOKEN = "treg-test-key";
      },
    ],
  ])("spends no money and no place while %s", async (_case, refusal, begin, end) => {
    const vendor = answerSearch("acme");
    await begin();
    const before = await costRows(productId);

    for (let count = 0; count < 41; count += 1) {
      await expect(search()).resolves.toEqual(refusal);
    }

    await expect(costRows(productId)).resolves.toEqual(before);
    await end();
    await settleBackgroundWork();
    expect(vendor).toEqual([]);
    expect(mockReportMessage).toHaveBeenCalledTimes(1);
    expect(mockReportError).not.toHaveBeenCalled();
    await expect(search()).resolves.toMatchObject({ status: "found" });
  });

  it("never passes the cap of the product, however many searches run at once", async () => {
    const names = namesOf(8);
    const vendor = names.map((name) => answerSearch(name));
    await spend("setup:posts", SETUP_CAP_MICROS - 2 * SEARCH_MICROS - 1);

    const outcomes = await Promise.all(names.map(async (name) => search(name)));

    expect(outcomes.filter(({ status }) => status === "found")).toHaveLength(2);
    expect(vendor.flat()).toHaveLength(2);
    await expect(spentInSetup()).resolves.toBeLessThanOrEqual(SETUP_CAP_MICROS);
  });

  it("charges a failing vendor at its highest price until the cap is reached", async () => {
    const vendor = answerSearch("acme", vendorDown());
    await spend("setup:posts", SETUP_CAP_MICROS - 2 * SEARCH_MICROS);

    const outcomes = [await search(), await search(), await search()];

    expect(outcomes).toEqual([UNAVAILABLE, UNAVAILABLE, LIMIT_REACHED]);
    expect(vendor).toHaveLength(2);
    await expect(spentInSetup()).resolves.toBe(SETUP_CAP_MICROS);
  });

  it.each<[string, unknown]>([
    ["is down", vendorDown()],
    ["has a full queue", queueIsFull()],
    ["answers something else", { message: RAW_VENDOR_TEXT }],
    ["answers with entries of another shape", { elements: [{ title: RAW_VENDOR_TEXT }] }],
  ])("is unavailable and reported when the vendor %s, and tries again", async (_case, answer) => {
    answerSearch("acme", answer);

    await expect(search()).resolves.toEqual(UNAVAILABLE);
    await settleBackgroundWork();

    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { name: "companySearch", phase: "setup_request", productId },
    });
    expect(reportedErrors()).not.toContain(RAW_VENDOR_TEXT);
    expect(reportedErrors()).not.toContain("acme");

    answerSearch("acme");
    await expect(search()).resolves.toMatchObject({ status: "found" });
  });

  it("does not hide a failure of its own as a failure of the vendor, and reports it once", async () => {
    const err = new Error("D1 down");
    answerSearch("acme");
    vi.spyOn(repositories.providerUsage, "reserveCost").mockRejectedValueOnce(err);

    const res = await sendSearch(owner);
    await settleBackgroundWork();

    expect(res.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    expect(mockReportError).toHaveBeenCalledTimes(1);
    expect(mockReportError.mock.calls[0]?.[0]).toBe(err);
  });

  it("finishes, pays and keeps a search whose page was left", async () => {
    const asked = Promise.withResolvers<undefined>();
    const answer = Promise.withResolvers<Response>();
    routeFetch(searchUrl("acme"), async () => {
      asked.resolve(undefined);
      return answer.promise;
    });
    const abandoned = sendSearch(owner);
    await asked.promise;
    await expect(costRows(productId)).resolves.toMatchObject([{ units: 0 }]);

    answer.resolve(foundCompanies());
    await settleBackgroundWork();

    await expect(costRows(productId)).resolves.toEqual([
      { costMicros: SEARCH_MICROS, operation: `setup:${SEARCH_OPERATION}`, units: 1 },
    ]);
    const vendor = answerSearch("acme");
    await expect(search()).resolves.toEqual({ companies: [acmeMatch], status: "found" });
    expect(vendor).toEqual([]);
    await abandoned;
  });

  it("answers though the place of a refused search cannot be given back", async () => {
    await spend("setup:posts", SETUP_CAP_MICROS);
    respondWith("RATE_LIMITER", "*", async ({ action }) => {
      if (action === "window-release") {
        throw new Error("limits unavailable");
      }

      return { resetAt: Date.now(), totalHits: 1 };
    });

    await expect(search()).resolves.toEqual(LIMIT_REACHED);
    expect(mockReportError).toHaveBeenCalledWith(expect.any(Error), {
      extra: { phase: "daily_count_release" },
    });
  });
});

describe("GET /api/organizations/{organizationId}/companies/details (integration)", () => {
  const PAGE = "https://linkedin.com/company/globex";
  const ICON = "https://media.brand.dev/globex-icon.png";
  const FAVICON = "https://media.brand.dev/globex-favicon.png";
  const socials = {
    linkedin: "https://www.linkedin.com/company/Globex/",
    x: "https://x.com/Globex",
  };
  const globex = {
    domain: "www.globex.example",
    favicon: { url: FAVICON },
    icon: { dark: null, light: { url: ICON } },
    name: "Globex",
    socials,
  };
  const FOUND: CompanyDetailsDto = {
    domain: "globex.example",
    linkedinUrl: PAGE,
    logoUrl: ICON,
    xHandle: "globex",
  };
  const PICKED = { linkedinUrl: PAGE, name: "Globex" };

  function found(details: CompanyDetailsDto): CompanyDetailsAnswerDto {
    return { details, status: "found" };
  }

  it("looks a picked company up with one paid call, and answers everyone after that from the cache", async () => {
    const vendor = answerBrand(globex);

    await expect(findDetails(PICKED)).resolves.toEqual(found(FOUND));

    await expect(vendor[0]?.json()).resolves.toMatchObject({ name: "Globex", type: "by_name" });
    const paid = [expect.objectContaining({ operation: "setup:profile.company_details" })];
    await expect(costRows(productId)).resolves.toEqual(paid);

    const counted = countCalls();
    await expect(findDetails({ ...PICKED, name: "GLOBEX" })).resolves.toEqual(found(FOUND));
    await expect(findDetails(PICKED, await seedAnotherOwner())).resolves.toEqual(found(FOUND));
    expect(vendor).toHaveLength(1);
    expect(countCalls()).toBe(counted);
    await expect(costRows(productId)).resolves.toEqual(paid);
  });

  it("looks a known website up by its address, and takes that company whatever its name", async () => {
    const vendor = answerBrand({ ...globex, name: "Globex Worldwide" });

    await expect(
      findDetails({ domain: "WWW.Globex.Example", name: "Something else" }),
    ).resolves.toEqual(found(FOUND));
    await expect(vendor[0]?.json()).resolves.toMatchObject({
      domain: "globex.example",
      type: "by_domain",
    });
  });

  it.each<[string, object | null, CompanyDetailsDto]>([
    ["the same page", { ...globex, name: "Globex Worldwide" }, FOUND],
    [
      "the same name, without a page",
      { ...globex, name: "Globex, Inc.", socials: { x: socials.x } },
      { ...FOUND, linkedinUrl: null },
    ],
    [
      "another page, whatever its name",
      { ...globex, socials: { ...socials, linkedin: "https://linkedin.com/company/globe" } },
      NO_DETAILS,
    ],
    ["another name, without a page", { ...globex, name: "Globe", socials: {} }, NO_DETAILS],
    ["no name", { ...globex, name: null, socials: {} }, NO_DETAILS],
    ["no account", { ...globex, socials: { linkedin: PAGE } }, { ...FOUND, xHandle: null }],
    ["no public website", { ...globex, domain: "crm.internal" }, { ...FOUND, domain: null }],
    ["no website", { ...globex, domain: null }, { ...FOUND, domain: null }],
    ["nothing", null, NO_DETAILS],
  ])("takes a company found by name only with %s", async (_case, brand, details) => {
    answerBrand(brand);

    await expect(findDetails(PICKED)).resolves.toEqual(found(details));
  });

  it.each<[string, object, string | null]>([
    ["its favicon when it has no icon", { icon: null }, FAVICON],
    [
      "its favicon when its icon needs a dark background",
      { icon: { light: null }, logos: [{ mode: "dark", type: "icon", url: ICON }] },
      FAVICON,
    ],
    [
      "another icon for a light page before its favicon",
      { icon: null, logos: [{ mode: "has_opaque_background", type: "icon", url: ICON }] },
      ICON,
    ],
    [
      "a compact wordmark when there is nothing else",
      { favicon: null, icon: null, logo: { light: { height: 64, url: ICON, width: 96 } } },
      ICON,
    ],
    [
      "none when there is only a wide wordmark",
      { favicon: null, icon: null, logo: { light: { height: 233, url: ICON, width: 916 } } },
      null,
    ],
    [
      "its favicon when its icon is an SVG",
      { icon: { light: { url: "https://media.brand.dev/globex.svg" } } },
      FAVICON,
    ],
    [
      "its favicon when its icon is on another host",
      { icon: { light: { url: "https://evil.example/icon.png" } } },
      FAVICON,
    ],
    ["none without a picture", { favicon: null, icon: null }, null],
    [
      "none when the pictures moved to another host",
      { favicon: { url: "https://cdn.example/a.png" }, icon: null },
      null,
    ],
    [
      "none over plain http",
      { favicon: { url: "http://media.brand.dev/a.png" }, icon: null },
      null,
    ],
    ["none from an answer of another shape", { favicon: "a.png", icon: [ICON] }, null],
  ])("takes as the logo %s", async (_case, images, logoUrl) => {
    answerBrand({ ...globex, ...images });

    await expect(findDetails(PICKED)).resolves.toEqual(found({ ...FOUND, logoUrl }));
  });

  it("compares names while no page is known, and has nothing for a website without a brand", async () => {
    answerBrand({ ...globex, name: "Globex GmbH" });
    await expect(findDetails({ name: "Globex" })).resolves.toEqual(found(FOUND));
    await expect(findDetails({ name: "Globe" })).resolves.toEqual(found(NO_DETAILS));

    answerBrand(null);
    await expect(findDetails({ domain: "initech.example", name: "Initech" })).resolves.toEqual(
      found(NO_DETAILS),
    );
  });

  it.each(["HP", "a".repeat(31)])("asks nothing for the name %j", async (name) => {
    const vendor = answerBrand({ ...globex, name });

    await expect(findDetails({ linkedinUrl: PAGE, name })).resolves.toEqual(found(NO_DETAILS));
    expect(vendor).toEqual([]);
  });

  it.each<[string, () => Request[], CompanyDetailsDto, number]>([
    ["a company for a week", () => answerBrand(globex), FOUND, time.ONE_WEEK],
    [
      "an answer that the vendor did not finish for a day",
      () => answerBrand({ ...globex, socials: { linkedin: PAGE } }, true),
      { ...FOUND, xHandle: null },
      time.ONE_DAY,
    ],
    [
      "that a company is unknown for a day",
      () =>
        answerFetch(BRAND_URL, () =>
          Response.json(
            { error_code: "NOT_FOUND", message: RAW_VENDOR_TEXT },
            { status: httpStatus.NOT_FOUND },
          ),
        ),
      NO_DETAILS,
      time.ONE_DAY,
    ],
  ])("remembers %s", async (_case, answer, details, lifetimeMs) => {
    const vendor = answer();
    const start = Date.now();
    vi.useFakeTimers({ now: start, toFake: ["Date"] });
    await expect(findDetails(PICKED)).resolves.toEqual(found(details));
    const { length } = vendor;

    vi.setSystemTime(start + lifetimeMs - time.ONE_MINUTE);
    await expect(findDetails(PICKED)).resolves.toEqual(found(details));
    expect(vendor).toHaveLength(length);

    vi.setSystemTime(start + lifetimeMs + time.ONE_MINUTE);
    await expect(findDetails(PICKED)).resolves.toEqual(found(details));
    expect(vendor.length).toBeGreaterThan(length);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("says that it is unavailable while the vendor is down, and asks again", async () => {
    answerFetch(BRAND_URL, vendorDown);
    await expect(findDetails(PICKED)).resolves.toEqual(UNAVAILABLE);
    expect(reportedErrors()).not.toContain(RAW_VENDOR_TEXT);

    answerBrand(globex);
    await expect(findDetails(PICKED)).resolves.toEqual(found(FOUND));
  });

  it("does not take an answer without anything for an unknown company when it is unfinished", async () => {
    answerBrand({ name: null }, true);
    await expect(findDetails(PICKED)).resolves.toEqual(UNAVAILABLE);
  });

  it("counts with the company searches of the day", async () => {
    const vendor = answerBrand(globex);
    const counts = Array.from({ length: 40 }, async () =>
      countForToday("companySearch", { ipAddress, user: organization.owner }),
    );
    expect(await Promise.all(counts)).not.toContain(null);

    await expect(findDetails(PICKED)).resolves.toEqual(LIMIT_REACHED);
    expect(vendor).toEqual([]);
  });

  it.each<Record<string, string>>([
    { domain: "globex.example" },
    { domain: "localhost", name: "Globex" },
    { linkedinUrl: "https://linkedin.com/in/jane-doe", name: "Globex" },
  ])("refuses %j without counting anything", async (company) => {
    const res = await sendFindDetails(company, owner);

    expect(res.status).toBe(httpStatus.BAD_REQUEST);
    expect(durableObjectCalls).toEqual([]);
  });
});

describe("GET /api/organizations/{organizationId}/companies/logo (integration)", () => {
  const PAGE = "https://linkedin.com/company/globex";
  const X_LOGO = "https://pbs.twimg.com/profile_images/7/globex_200x200.jpg";
  const LINKEDIN_LOGO = "https://media.licdn.com/dms/image/v2/globex/logo.png?e=1&t=a";
  const WEBSITE_LOGO = "https://media.brand.dev/globex.png";
  const WEBSITE_SVG = "https://media.brand.dev/globex.svg";
  const DEFAULT_X_PICTURE =
    "https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png";
  const DEFAULT_LINKEDIN_PICTURE = "https://static.licdn.com/aero-v1/sc/h/ghost";
  const ALL = { domain: "globex.example", linkedinUrl: PAGE, name: "Globex", xHandle: "Globex" };
  const FROM_X = { name: "Globex", xHandle: "Globex" };
  const FROM_WEBSITE = { domain: "globex.example", name: "Globex" };
  const NO_LOGO: CompanyLogoAnswerDto = { logoUrl: null, status: "found" };

  function found(logoUrl: string): CompanyLogoAnswerDto {
    return { logoUrl, status: "found" };
  }

  function answerX(picture: Response | string = X_LOGO, handle = "Globex"): Request[] {
    return answerFetch(`https://api.socialdata.tools/twitter/user/${handle}`, () =>
      typeof picture === "string"
        ? Response.json({
            profile_image_url_https: picture.replace("_200x200", "_normal"),
            screen_name: handle.toLowerCase(),
          })
        : picture.clone(),
    );
  }

  function answerLinkedin(logo: Response | string = LINKEDIN_LOGO, query = "Globex"): Request[] {
    return answerSearch(
      query,
      typeof logo === "string"
        ? { elements: [acme, { linkedinUrl: PAGE, logo, name: "Globex", universalName: "globex" }] }
        : logo,
    );
  }

  function answerWebsite(url: string | null = WEBSITE_LOGO, partial = false): Request[] {
    return answerBrand({ favicon: url === null ? null : { url } }, partial);
  }

  it.each<[string, () => Request[][], CompanyLogoAnswerDto, number[]]>([
    [
      "X, and asks nobody else",
      () => [answerX(), answerLinkedin(), answerWebsite()],
      found(X_LOGO),
      [1, 0, 0],
    ],
    [
      "the same page on LinkedIn when X has only a default picture",
      () => [answerX(DEFAULT_X_PICTURE), answerLinkedin(), answerWebsite()],
      found(LINKEDIN_LOGO),
      [1, 1, 0],
    ],
    [
      "the website when LinkedIn has only a default picture too",
      () => [answerX(DEFAULT_X_PICTURE), answerLinkedin(DEFAULT_LINKEDIN_PICTURE), answerWebsite()],
      found(WEBSITE_LOGO),
      [1, 1, 1],
    ],
    [
      "nowhere when nobody has a picture",
      () => [
        answerX(new Response(null, { status: httpStatus.NOT_FOUND })),
        answerSearch("Globex", { elements: [acme] }),
        answerWebsite(null),
      ],
      NO_LOGO,
      [1, 1, 1],
    ],
    [
      "nowhere when the website answer names no company",
      () => [
        answerX(DEFAULT_X_PICTURE),
        answerSearch("Globex", { elements: [acme] }),
        answerFetch(BRAND_URL, () => Response.json({ brand: null })),
      ],
      NO_LOGO,
      [1, 1, 1],
    ],
  ])("takes the logo from %s", async (_case, answer, logo, asked) => {
    const vendors = answer();

    await expect(findLogo(ALL)).resolves.toEqual(logo);

    expect(vendors.map(({ length }) => length)).toEqual(asked);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>, string]>([
    ["LinkedIn page", { linkedinUrl: PAGE, name: "Globex" }, LINKEDIN_LOGO],
    ["website", FROM_WEBSITE, WEBSITE_LOGO],
  ])("asks only the %s when nothing else is known", async (_case, company, logoUrl) => {
    answerLinkedin();
    answerWebsite();

    await expect(findLogo(company)).resolves.toEqual(found(logoUrl));
    await expect(costRows(productId)).resolves.toHaveLength(1);
  });

  it("pays once, and answers everyone after that from the cache without counting", async () => {
    const vendor = answerX();
    await expect(findLogo(FROM_X)).resolves.toEqual(found(X_LOGO));
    const paid = [{ costMicros: 200, operation: "setup:twitter.user", units: 1 }];
    await expect(costRows(productId)).resolves.toEqual(paid);
    const counted = countCalls();

    await expect(findLogo({ name: "GLOBEX", xHandle: "@globex" })).resolves.toEqual(found(X_LOGO));
    await expect(findLogo(FROM_X, await seedAnotherOwner())).resolves.toEqual(found(X_LOGO));

    expect(vendor).toHaveLength(1);
    expect(countCalls()).toBe(counted);
    await expect(costRows(productId)).resolves.toEqual(paid);
  });

  it("holds no money back for a request that X rejected", async () => {
    answerX(new Response(null, { status: httpStatus.TOO_MANY_REQUESTS }));

    await expect(findLogo(FROM_X)).resolves.toEqual(UNAVAILABLE);
    await expect(costRows(productId)).resolves.toEqual([
      { costMicros: 0, operation: "setup:twitter.user", units: 0 },
    ]);
  });

  it("skips a source whose key is missing, and is unavailable when no key is left", async () => {
    const vendor = answerX();
    answerWebsite();
    env.SOCIALDATA_API_KEY = undefined;

    try {
      await expect(findLogo(FROM_X)).resolves.toEqual(UNAVAILABLE);
      expect(countCalls()).toBe(0);
      await expect(findLogo({ ...FROM_X, ...FROM_WEBSITE })).resolves.toEqual(found(WEBSITE_LOGO));
    } finally {
      env.SOCIALDATA_API_KEY = "socialdata-test-key";
    }

    expect(vendor).toEqual([]);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("goes on after a source that fails, reports it, and keeps nothing without a picture", async () => {
    answerX(vendorDown());
    answerWebsite(null);

    await expect(findLogo({ ...FROM_X, ...FROM_WEBSITE })).resolves.toEqual(UNAVAILABLE);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { phase: "company_logo", productId },
    });

    answerWebsite();
    await expect(findLogo({ ...FROM_X, ...FROM_WEBSITE })).resolves.toEqual(found(WEBSITE_LOGO));
  });

  it.each<[string, Record<string, string>, () => Request[], CompanyLogoAnswerDto, number]>([
    ["a logo for a week", FROM_WEBSITE, () => answerWebsite(), found(WEBSITE_LOGO), time.ONE_WEEK],
    [
      "that a website is unknown for a week",
      FROM_WEBSITE,
      () =>
        answerFetch(BRAND_URL, () =>
          Response.json({ error_code: "NOT_FOUND" }, { status: httpStatus.NOT_FOUND }),
        ),
      NO_LOGO,
      time.ONE_WEEK,
    ],
    [
      "an answer that the website lookup did not finish for a day",
      FROM_WEBSITE,
      () => answerWebsite(null, true),
      NO_LOGO,
      time.ONE_DAY,
    ],
    [
      "a logo found after another source failed for a day",
      { ...FROM_X, ...FROM_WEBSITE },
      () => {
        answerX(vendorDown());
        return answerWebsite();
      },
      found(WEBSITE_LOGO),
      time.ONE_DAY,
    ],
  ])("remembers %s", async (_case, company, answer, logo, lifetimeMs) => {
    const vendor = answer();
    const start = Date.now();
    vi.useFakeTimers({ now: start, toFake: ["Date"] });
    await expect(findLogo(company)).resolves.toEqual(logo);

    vi.setSystemTime(start + lifetimeMs - time.ONE_MINUTE);
    await expect(findLogo(company)).resolves.toEqual(logo);
    expect(vendor).toHaveLength(1);

    vi.setSystemTime(start + lifetimeMs + time.ONE_MINUTE);
    await expect(findLogo(company)).resolves.toEqual(logo);
    expect(vendor).toHaveLength(2);
  });

  it("has a daily count of its own", async () => {
    const vendor = answerX();
    answerSearch("acme");
    const counts = Array.from({ length: 40 }, async () =>
      countForToday("companyLogo", { ipAddress, user: organization.owner }),
    );
    expect(await Promise.all(counts)).not.toContain(null);

    await expect(findLogo(FROM_X)).resolves.toEqual(LIMIT_REACHED);
    expect(vendor).toEqual([]);
    await expect(search()).resolves.toMatchObject({ status: "found" });
  });

  it("stops at the spending limit of the setup, and keeps nothing", async () => {
    answerX(DEFAULT_X_PICTURE);
    const website = answerWebsite();
    await spend("setup:posts", SETUP_CAP_MICROS - 1000);

    await expect(findLogo({ ...FROM_X, ...FROM_WEBSITE })).resolves.toEqual(LIMIT_REACHED);
    expect(website).toEqual([]);

    await prisma.providerUsage.deleteMany();
    await expect(findLogo({ ...FROM_X, ...FROM_WEBSITE })).resolves.toEqual(found(WEBSITE_LOGO));
  });

  it("only ever answers an https address of a known host, never an SVG, and never changes the profile", async () => {
    await subscribe();
    const before = await stored();
    const picture = fc.constantFrom(
      X_LOGO,
      LINKEDIN_LOGO,
      WEBSITE_LOGO,
      WEBSITE_SVG,
      DEFAULT_X_PICTURE,
      "http://pbs.twimg.com/globex.png",
      "https://evil.example/globex.png",
      "javascript:alert(1)",
      null,
    );
    const answer = fc.record({ linkedin: picture, website: picture, x: picture });
    let run = 0;

    await fc.assert(
      fc.asyncProperty(answer, async ({ linkedin, website, x }) => {
        run += 1;
        const name = `globex ${String(run)}`;
        const handle = `globex${String(run)}`;
        answerX(x ?? vendorDown(), handle);
        answerLinkedin(linkedin ?? vendorDown(), name);
        answerWebsite(website);

        const logo = await findLogo({ ...ALL, name, xHandle: handle });

        const logoUrl = logo.status === "found" ? logo.logoUrl : null;
        expect(externalImageSrc(logoUrl, ["brand", "linkedin", "x"])).toBe(logoUrl);
        expect(logoUrl).not.toBe(WEBSITE_SVG);
      }),
      { numRuns: 20 },
    );

    await expect(stored()).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);
  });

  it.each<Record<string, string>>([
    { name: "Globex" },
    { xHandle: "globex" },
    { domain: "localhost", name: "Globex" },
    { name: "Globex", xHandle: "not a handle" },
  ])("refuses %j without counting anything", async (company) => {
    const res = await sendFindLogo(company, owner);

    expect(res.status).toBe(httpStatus.BAD_REQUEST);
    expect(durableObjectCalls).toEqual([]);
  });
});

describe("POST /api/organizations/{organizationId}/product/keyword-suggestions (integration)", () => {
  it("adds ten new clean ideas at most, and never repeats a known one", async () => {
    await changeStored({
      targetCompanySizes: ["1-10"],
      targetCompanyTypes: ["Startup"],
      targetIndustries: ["Design"],
      targetLocations: ["Europe"],
      targetTitles: ["Studio owner"],
    });
    const before = await stored();
    const model = answerIdeas(
      "Invoices LATE",
      "work, unpaid!",
      '"Waiting for Payment"',
      "payment waiting for",
      "https://evil.example",
      "one two three four five six seven eight nine",
      "k".repeat(90),
      ...Array.from({ length: 12 }, (_, index) => `idea number ${String(index)}`),
    );
    const ideas = [
      "waiting for payment",
      ...Array.from({ length: 9 }, (_, index) => `idea number ${String(index)}`),
    ];

    await expect(suggest()).resolves.toMatchObject({
      added: 10,
      product: { keywordSuggestions: ["unpaid work", ...ideas], keywords: ["late invoices"] },
      status: "found",
    });

    await expect(stored()).resolves.toEqual({
      ...before,
      keywordSuggestions: ["unpaid work", ...ideas],
      rows: expect.anything(),
      updatedAt: expect.any(Date),
    });
    expect(model).toHaveLength(1);
    await expect(modelInput(model[0]?.clone())).resolves.toMatchObject({
      company_sizes: ["1-10"],
      company_types: ["Startup"],
      description: "Reminds late payers",
      industries: ["Design"],
      job_titles: ["Studio owner"],
      known_phrases: ["late invoices", "unpaid work"],
      offer: "Chases invoices",
      places: ["Europe"],
    });
    await expect(costRows(productId)).resolves.toEqual([
      { costMicros: 1000, operation: `setup:${IDEAS_OPERATION}`, units: 900 },
    ]);
  });

  it("says so when every idea is known, and changes nothing", async () => {
    const before = await stored();
    answerIdeas("late invoices", "UNPAID work");

    await expect(suggest()).resolves.toMatchObject({ added: 0, status: "found" });
    await expect(stored()).resolves.toEqual(before);
  });

  it("fills the list to its limit, and asks nothing once it is full", async () => {
    const known = Array.from({ length: 38 }, (_, index) => `known phrase ${String(index)}`);
    await changeStored({ keywordSuggestions: known });
    const model = answerIdeas("first idea", "second idea", "third idea");

    await expect(suggest()).resolves.toMatchObject({
      added: 2,
      product: { keywordSuggestions: [...known, "first idea", "second idea"] },
    });
    const counted = countCalls();

    await expect(suggest()).resolves.toMatchObject({ added: 0, status: "found" });
    expect(model).toHaveLength(1);
    expect(countCalls()).toBe(counted);
  });

  it("keeps what the owner saved during the call, and does not repeat that either", async () => {
    answerModel(
      {},
      {},
      {
        ideas: async () => {
          await request(owner, "PATCH", "product", {
            keywords: ["first idea"],
            targetTitles: ["Bookkeeper"],
          });
          return cheapIdeas("first idea", "second idea");
        },
      },
    );

    await expect(suggest()).resolves.toMatchObject({ added: 1, status: "found" });
    await expect(stored()).resolves.toMatchObject({
      keywordSuggestions: ["unpaid work", "second idea"],
      keywords: ["first idea"],
      targetTitles: ["Bookkeeper"],
    });
  });

  it.each<[string, Partial<ProductData> | null]>([
    ["is being worked out again", { status: "building" }],
    ["got another website", { url: "https://other.example" }],
    ["got another description", { description: "Draws logos" }],
    ["was deleted", null],
  ])("adds nothing to a product that %s during the call", async (_case, change) => {
    answerModel(
      {},
      {},
      {
        ideas: async () => {
          await (change === null
            ? prisma.product.delete({ where: { id: productId } })
            : changeStored(change));
          return cheapIdeas("first idea");
        },
      },
    );

    await expect(suggest()).resolves.toEqual(NOT_READY);
    expect((await stored())?.keywordSuggestions ?? ["unpaid work"]).toEqual(["unpaid work"]);
  });

  it("gives up when the product keeps changing", async () => {
    answerIdeas("first idea");
    vi.spyOn(repositories.product, "updateIfUnchanged").mockResolvedValue(null);

    const res = await sendSuggest(owner);

    expect(res.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
  });

  it.each(["building", "needs_description"] as const)(
    "asks and counts nothing while the product is %s",
    async (status) => {
      await changeStored({ status });
      const model = answerIdeas("first idea");

      await expect(suggest()).resolves.toEqual(NOT_READY);
      expect(model).toEqual([]);
      expect(countCalls()).toBe(0);
    },
  );

  it.each<[string, Partial<ProductData>]>([
    ["offer", { offer: "" }],
    ["ideal customer", { icp: "" }],
    ["suggestions", { keywordSuggestions: [] }],
  ])("asks and counts nothing during onboarding while there is no %s", async (_case, change) => {
    await changeStored(change);
    const before = await stored();
    const model = answerIdeas("first idea");

    await expect(suggest()).resolves.toEqual(NOT_READY);
    await subscribe();
    await expect(suggest()).resolves.toEqual(NOT_READY);

    expect(model).toEqual([]);
    expect(countCalls()).toBe(0);
    await expect(costRows(productId)).resolves.toEqual([]);
    await expect(stored()).resolves.toEqual(before);
  });

  it("waits for the new customer after the description was changed", async () => {
    const model = answerIdeas("first idea");
    const res = await request(owner, "PATCH", "product", { description: "Draws logos" });
    expect(res.status).toBe(httpStatus.OK);

    await expect(suggest()).resolves.toEqual(NOT_READY);
    expect(model).toEqual([]);
    await expect(stored()).resolves.toMatchObject({ keywordSuggestions: ["unpaid work"] });
  });

  it("finds the first ideas of a paying organization whose onboarding is finished", async () => {
    await subscribe();
    await changeStored({ icp: "", keywordSuggestions: [], offer: "", onboardingStep: null });
    answerIdeas("first idea");

    await expect(suggest()).resolves.toMatchObject({
      added: 1,
      product: { keywordSuggestions: ["first idea"] },
    });
  });

  it("finishes, pays and stores the ideas of a page that was left", async () => {
    const asked = Promise.withResolvers<undefined>();
    const answer = Promise.withResolvers<Response>();
    answerModel(
      {},
      {},
      {
        ideas: async () => {
          asked.resolve(undefined);
          return answer.promise;
        },
      },
    );
    const abandoned = sendSuggest(owner);
    await asked.promise;
    await expect(costRows(productId)).resolves.toMatchObject([{ units: 0 }]);

    answer.resolve(cheapIdeas("first idea"));
    await settleBackgroundWork();

    await expect(costRows(productId)).resolves.toEqual([
      { costMicros: 1000, operation: `setup:${IDEAS_OPERATION}`, units: 900 },
    ]);
    await expect(stored()).resolves.toMatchObject({
      keywordSuggestions: ["unpaid work", "first idea"],
    });
    await abandoned;
  });

  it("asks the model five times a day for one person, and twenty for one network", async () => {
    const model = answerIdeas("late invoices");

    for (let count = 0; count < 5; count += 1) {
      await expect(suggest()).resolves.toMatchObject({ status: "found" });
    }

    await expect(suggest()).resolves.toEqual(LIMIT_REACHED);
    expect(model).toHaveLength(5);

    const others = [await seedAnotherOwner(), await seedAnotherOwner(), await seedAnotherOwner()];

    for (const other of others) {
      for (let count = 0; count < 5; count += 1) {
        await expect(suggest(other)).resolves.toMatchObject({ status: "found" });
      }
    }

    await expect(suggest(await seedAnotherOwner())).resolves.toEqual(LIMIT_REACHED);
    expect(model).toHaveLength(20);
  });

  it("asks once, and never passes the cap, however many fail at once", async () => {
    const model = answerModel({}, {}, { ideas: vendorDown() });

    const outcomes = await Promise.all(Array.from({ length: 5 }, async () => suggest()));

    const failed = outcomes.filter(
      (outcome) => "reason" in outcome && outcome.reason !== "limit_reached",
    );
    expect(failed.length).toBeGreaterThan(0);
    expect(failed).toEqual(failed.map(() => UNAVAILABLE));
    expect(model).toHaveLength(failed.length);
    await expect(spentInSetup()).resolves.toBeLessThanOrEqual(SETUP_CAP_MICROS);
    await expect(suggest()).resolves.toEqual(LIMIT_REACHED);
    expect(reportedErrors()).not.toContain(RAW_VENDOR_TEXT);
  });

  it("counts a call without an answer for a day, and one with an answer for ever", async () => {
    const timeout = async () => Promise.reject(new DOMException("Timed out", "TimeoutError"));
    answerModel({}, {}, { ideas: timeout });
    await expect(suggest()).resolves.toEqual(UNAVAILABLE);
    await expect(suggest()).resolves.toEqual(UNAVAILABLE);
    await expect(suggest()).resolves.toEqual(LIMIT_REACHED);

    const isUnanswered = { productId, units: 0 };
    await prisma.providerUsage.updateMany({
      where: isUnanswered,
      data: { createdAt: new Date(Date.now() - time.ONE_DAY + time.ONE_MINUTE) },
    });
    await expect(suggest()).resolves.toEqual(LIMIT_REACHED);

    await prisma.providerUsage.updateMany({
      where: isUnanswered,
      data: { createdAt: new Date(Date.now() - time.ONE_DAY) },
    });
    answerIdeas("chase a client");
    await expect(suggest()).resolves.toMatchObject({ added: 1, status: "found" });

    await prisma.providerUsage.updateMany({
      where: { productId, units: { gt: 0 } },
      data: { costMicros: SETUP_CAP_MICROS, createdAt: new Date(Date.now() - time.ONE_YEAR) },
    });
    await expect(suggest()).resolves.toEqual(LIMIT_REACHED);
  });

  it("is unavailable without a key, and reports that once", async () => {
    const { OPENROUTER_API_KEY: key } = env;
    env.OPENROUTER_API_KEY = undefined;

    try {
      await expect(suggest()).resolves.toEqual(UNAVAILABLE);
      await expect(suggest()).resolves.toEqual(UNAVAILABLE);
    } finally {
      env.OPENROUTER_API_KEY = key;
    }

    await settleBackgroundWork();
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { missing: ["OPENROUTER_API_KEY"] },
    });
  });
});

describe.each([
  { ask: sendSearch, name: "the company search", operation: SEARCH_OPERATION },
  { ask: sendSuggest, name: "the keyword ideas", operation: IDEAS_OPERATION },
])("who may use $name (integration)", ({ ask, operation }) => {
  const MaxPriceSchema = z.object({ provider: z.object({ max_price: z.object({}) }) });
  let vendor: Request[];
  let model: Request[];

  beforeEach(() => {
    vendor = answerSearch("acme");
    model = answerIdeas("first idea");
  });

  function askerOf(user: SessionTestUser | null): Asker {
    return { organizationId: organization.organizationId, user };
  }

  async function expectNothingAsked(): Promise<void> {
    expect([...vendor, ...model]).toEqual([]);
    expect(durableObjectCalls).toEqual([]);
    await expect(costRows(productId)).resolves.toEqual([]);
  }

  async function askLogged(asker: Asker): Promise<{ lines: string[]; res: Response }> {
    let res = new Response();
    const lines = await captureConsoleLines(async () => {
      res = await ask(asker);
    });

    return { lines, res };
  }

  async function expectRefusal(user: SessionTestUser | null): Promise<void> {
    const res = await ask(askerOf(user));
    expect(res.status).toBe(httpStatus.OK);
    await expect(res.json()).resolves.toEqual({ data: NOT_ALLOWED, success: true });
  }

  async function expectError(
    user: SessionTestUser | null,
    status: number,
    message: string,
  ): Promise<void> {
    const res = await ask(askerOf(user));
    expect(res.status).toBe(status);
    expect(ErrorResponseSchema.parse(await res.json()).message).toBe(message);
  }

  it("gives up on a hanging vendor within the time that waitUntil leaves, and keeps its cost reserved", async () => {
    const timeout = new DOMException("Timed out", "TimeoutError");
    routeFetch(searchUrl("acme"), async () => Promise.reject(timeout));
    answerModel({}, {}, { ideas: async () => Promise.reject(timeout) });

    const { lines, res } = await askLogged(owner);
    await settleBackgroundWork();

    await expect(res.json()).resolves.toEqual({ data: UNAVAILABLE, success: true });
    expect(loggedLines(lines, "request")).toMatchObject([
      { refusal: "unavailable", status: httpStatus.OK },
    ]);
    expect(mockReportError).toHaveBeenCalledTimes(1);
    expect(reportedErrors()).toContain("did not answer within 25 seconds");
    await expect(costRows(productId)).resolves.toEqual([
      expect.objectContaining({ operation: `setup:${operation}`, units: 0 }),
    ]);
  });

  it("hides an organization from guests and strangers", async () => {
    await expectError(null, httpStatus.UNAUTHORIZED, errors.UNAUTHORIZED);
    await expectError(await seedUser(), httpStatus.NOT_FOUND, errors.NOT_FOUND);
    await expectNothingAsked();
  });

  it("lets nobody but the owner spend before the organization pays", async () => {
    const { admin, member } = organization;

    for (const user of [admin, member]) {
      await expectError(user, httpStatus.PAYMENT_REQUIRED, errors.ORGANIZATION_ACCESS_RESTRICTED);
    }

    await expectNothingAsked();
  });

  it("refuses an owner whose onboarding is finished, or never began", async () => {
    await changeStored({ onboardingStep: null });
    await expectRefusal(organization.owner);

    await prisma.product.delete({ where: { id: productId } });
    await expectRefusal(organization.owner);
    await expectNothingAsked();
  });

  it("refuses the owner of an organization whose plan ended", async () => {
    await subscribe();
    await endPlan(organization);

    await expectRefusal(organization.owner);
    await expectNothingAsked();
  });

  it("lets owners and admins of a paying organization in, at its own cost", async () => {
    await subscribe();
    await changeStored({ onboardingStep: null });
    await expectError(organization.member, httpStatus.FORBIDDEN, errors.FORBIDDEN);
    await expectNothingAsked();

    const res = await ask(askerOf(organization.admin));
    await expect(res.json()).resolves.toMatchObject({ data: { status: "found" } });

    await expect(costRows(productId)).resolves.toEqual([expect.objectContaining({ operation })]);
    await expect(repositories.providerUsage.costMicrosSince(new Date(0))).resolves.toBeGreaterThan(
      0,
    );

    for (const request of vendor) {
      expect(request.headers.get("x-treg-route-max-cost")).toBe("0.004");
    }

    for (const request of model) {
      expect(MaxPriceSchema.safeParse(await request.json()).success).toBe(true);
    }

    serveDurableObjects();
    const ownerRes = await ask(askerOf(organization.owner));
    await expect(ownerRes.json()).resolves.toMatchObject({ data: { status: "found" } });
  });
});
