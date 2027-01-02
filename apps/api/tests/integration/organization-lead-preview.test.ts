import { errors, httpStatus, time } from "@huglead/shared/constants";
import {
  type LeadPreviewDto,
  LeadPreviewResponseSchema,
  type LeadPreviewStartDto,
  LeadPreviewStartResponseSchema,
  LeadResponseSchema,
} from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { previewConstants } from "../../src/engine/preview/constants.js";
import { changeProduct, createProduct, type ProductData } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { memorySource, phraseQuery, resetEngine } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
  seedUser,
} from "../helpers/organization-roster.js";
import {
  answerNoPersonSearch,
  COMPANY_URL,
  LINKEDIN_URL,
  PEOPLE_ENRICH_URL,
  PEOPLE_SEARCH_URL,
  REDDIT_URL,
  X_URL,
} from "../helpers/person-lookups.js";
import { answerImage } from "../helpers/pinned-pages.js";
import { costRows, endWhenStartedAgo, previewTimes, subscribePaying } from "../helpers/preview.js";
import { redditPage, redditUser, SCRAPE_URL } from "../helpers/reddit-answers.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";

  return { mockGetSession: vi.fn<() => Promise<unknown>>() };
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("paid"));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");

const web = sessionClient(app, mockGetSession);
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");
const LOOKED_UP = { enrichedAt: new Date() };

let organization: OrganizationRoster;

async function seedProduct(data: Partial<ProductData> = {}) {
  return createProduct({
    organizationId: organization.organizationId,
    url: "https://acme.example",
    name: "Acme",
    offer: "Reminds late payers",
    onboardingStep: "leads",
    status: "ready",
    competitors: [],
    painPoints: [],
    exclusions: [],
    ...data,
  });
}

type SeededProduct = Awaited<ReturnType<typeof seedProduct>>;

async function seedSearch(product: SeededProduct, lastRunAt: Date | null): Promise<string> {
  const search = phraseQuery(product, `late payers ${randomUUID()}`);
  const { query } = await subscribeProduct(search, new Date(), memorySource().sources);
  await prisma.signalQuery.update({ where: { id: query.id }, data: { lastRunAt } });

  return query.id;
}

async function seedFound(product: SeededProduct, count: number, seed: LeadSeed = {}) {
  const leads = [];

  for (let index = 0; index < count; index += 1) {
    leads.push(
      await seedLead(product, {
        person: LOOKED_UP,
        ...seed,
        lead: { createdAt: new Date(LONG_AGO.getTime() + index), ...seed.lead },
      }),
    );
  }

  return leads;
}

async function spendAll({ id: productId }: SeededProduct): Promise<void> {
  await prisma.providerUsage.create({
    data: {
      provider: "context_dev",
      operation: "preview:people.enrich",
      productId,
      units: 20,
      costMicros: previewConstants.runCapMicros,
    },
  });
}

async function enrichAll(leads: ReadonlyArray<{ id: string }>): Promise<void> {
  await deliverJobs(leads.map(({ id: leadId }) => ({ type: "lead.enrich", leadId })));
}

function pathOf(rest = "preview", { organizationId } = organization): string {
  return `/organizations/${organizationId}/${rest}`;
}

async function read(user = organization.owner): Promise<LeadPreviewDto | null> {
  const response = await web(user, "GET", pathOf());
  expect(response.status).toBe(httpStatus.OK);

  return LeadPreviewResponseSchema.parse(await response.json()).data;
}

async function start(): Promise<LeadPreviewStartDto> {
  const response = await web(organization.owner, "POST", pathOf());
  expect(response.status).toBe(httpStatus.OK);

  return LeadPreviewStartResponseSchema.parse(await response.json()).data;
}

async function decide(
  method: "DELETE" | "PUT",
  leadId: string,
  user: SessionTestUser = organization.owner,
): Promise<Response> {
  return web(
    user,
    method,
    pathOf(`leads/${leadId}/rejection`),
    method === "PUT" ? { reason: "wrong_role" } : undefined,
  );
}

async function expectRefusal(response: Response, status: number, message: string): Promise<void> {
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toMatchObject({ message, success: false });
}

beforeEach(async () => {
  await resetEngine();
  await prisma.company.deleteMany();
  await removeSeededOrganizations();
  organization = await seedPaidOrganization();
  await prisma.organizationSubscription.deleteMany({
    where: { organizationId: organization.organizationId },
  });
});

afterAll(async () => {
  await resetEngine();
  await prisma.company.deleteMany();
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("starting a preview (integration)", () => {
  it("starts once and then shows that it is planned", async () => {
    const product = await seedProduct();
    await expect(read()).resolves.toBeNull();

    await expect(start()).resolves.toEqual({ status: "started" });
    await expect(start()).resolves.toEqual({ status: "started" });

    expect(sentJobs).toEqual([{ type: "profile.build", productId: product.id }]);
    await expect(read()).resolves.toEqual({
      leads: [],
      photosPending: false,
      posts: { found: 0, read: 0 },
      retryAt: null,
      searches: { done: 0, planning: true, sources: [], total: 0 },
      status: "searching",
    });
  });

  it("says why it does not start", async () => {
    await expect(start()).resolves.toEqual({ reason: "not_ready", status: "refused" });

    const product = await seedProduct();
    await seedSearch(product, null);
    await expect(start()).resolves.toEqual({ reason: "limit_reached", status: "refused" });

    await subscribePaying(organization.organizationId);
    await expect(start()).resolves.toEqual({ reason: "not_allowed", status: "refused" });
  });
});

describe("reading a preview (integration)", () => {
  it("shows the first five people as they were found, with who they are and why", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.searching() });
    await seedSearch(product, new Date());
    await seedSearch(product, null);
    const { id: companyId } = await prisma.company.create({
      data: {
        domain: "orbit.example",
        enrichedAt: new Date(),
        industry: "Software Development",
        location: "Lisbon",
        name: "Orbit Labs",
      },
    });
    const [first] = await seedFound(product, 1, {
      grade: { kind: "complaining", whyNow: "Waits weeks for payment" },
      lead: { topScore: 71 },
      person: { ...LOOKED_UP, companyId, name: "Robin Orbit", role: "Studio owner" },
    });
    await seedFound(product, 1, { lead: { status: "hidden" } });
    const others = await seedFound(product, 5, {
      lead: { createdAt: undefined, topScore: 95 },
      person: { ...LOOKED_UP, location: "Porto, Portugal" },
    });

    const preview = await read();

    expect(preview).toMatchObject({
      posts: { found: 7, read: 0 },
      retryAt: null,
      searches: { done: 1, planning: false, sources: ["reddit"], total: 2 },
      status: "done",
    });
    expect(preview?.leads.map(({ id }) => id)).toEqual(
      [first, ...others.slice(0, 4)].map((lead) => lead?.id),
    );
    expect(preview?.leads[0]).toMatchObject({
      company: "Orbit Labs",
      industry: "Software Development",
      location: "Lisbon",
      name: "Robin Orbit",
      role: "Studio owner",
      signal: { kind: "complaining", source: "reddit" },
      whyNow: "Waits weeks for payment",
    });
    expect(preview?.leads[1]).toMatchObject({ industry: null, location: "Porto, Portugal" });
  });

  it("waits for the lookup of a person, but not longer than a minute", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const [lead] = await seedFound(product, 1, {
      lead: { createdAt: new Date(), personKey: "https://linkedin.com/in/robin" },
      person: undefined,
    });

    await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

    await prisma.lead.update({
      where: { id: lead?.id },
      data: { createdAt: new Date(Date.now() - time.ONE_MINUTE) },
    });
    await prisma.signalGrade.updateMany({ data: { gradedAt: new Date() } });

    await expect(read()).resolves.toMatchObject({ leads: [{ id: lead?.id }], status: "done" });
  });

  it("waits for the company of a person who is known", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const { id: companyId } = await repositories.company.findOrCreate({ domain: "orbit.example" });
    await seedFound(product, 1, {
      lead: { createdAt: new Date() },
      person: { ...LOOKED_UP, companyId },
    });
    await prisma.signalGrade.updateMany({ data: { gradedAt: new Date() } });
    await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

    await prisma.company.update({ where: { id: companyId }, data: LOOKED_UP });
    await expect(read()).resolves.toMatchObject({ leads: [{}], status: "done" });
  });

  it("waits up to a minute for an employer known only by name that may miss a target", async () => {
    const product = await seedProduct({
      previewEndsAt: previewTimes.searched(),
      targetLocations: ["Germany"],
    });
    await seedSearch(product, new Date());
    const [lead] = await seedFound(product, 1, {
      lead: { createdAt: new Date() },
      person: { ...LOOKED_UP, company: "Orbit Labs" },
    });
    await prisma.signalGrade.updateMany({ data: { gradedAt: new Date() } });
    await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

    const shown = { leads: [{ id: lead?.id }], status: "done" };
    await changeProduct(product.id, { targetLocations: [] });
    await expect(read()).resolves.toMatchObject(shown);

    await changeProduct(product.id, { targetLocations: ["Germany"] });
    await prisma.lead.update({
      where: { id: lead?.id },
      data: { createdAt: new Date(Date.now() - time.ONE_MINUTE) },
    });
    await expect(read()).resolves.toMatchObject(shown);
  });

  it("keeps showing a person whose post is gone", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.ended() });
    await seedSearch(product, new Date());
    const [lead] = await seedFound(product, 1, { signal: null });

    await expect(read()).resolves.toMatchObject({
      leads: [{ id: lead?.id, signal: null }],
      status: "done",
    });
  });

  it("shows a person nobody can look up at once", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const [lead] = await seedFound(product, 1, {
      lead: { createdAt: new Date() },
      person: undefined,
    });
    await prisma.signalGrade.updateMany({ data: { gradedAt: new Date() } });

    await expect(read()).resolves.toMatchObject({ leads: [{ id: lead?.id }], status: "done" });
  });

  it("waits as long for who takes the place of a hidden lead, and keeps showing the others", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const [hidden] = await seedFound(product, 1, {
      lead: { status: "hidden", statusChangedAt: new Date() },
    });
    const found = [];

    for (const index of [1, 2, 3, 4, 5]) {
      found.push(
        ...(await seedFound(product, 1, {
          lead: {
            createdAt: new Date(LONG_AGO.getTime() + index),
            personKey: `https://linkedin.com/in/robin-${index}`,
          },
          person: undefined,
        })),
      );
    }

    await prisma.signalGrade.updateMany({ data: { gradedAt: new Date() } });
    const [ids, shown] = [found.map(({ id }) => ({ id })), found.slice(0, 4)];

    await expect(read()).resolves.toMatchObject({
      leads: shown.map(({ id }) => ({ id })),
      status: "searching",
    });

    await prisma.lead.update({ where: { id: hidden?.id }, data: { statusChangedAt: LONG_AGO } });
    await expect(read()).resolves.toMatchObject({ leads: ids, status: "done" });
  });

  it("goes on while the company of somebody who seems not to match is looked up", async () => {
    const product = await seedProduct({
      previewEndsAt: previewTimes.searched(),
      targetLocations: ["Germany"],
    });
    await seedSearch(product, new Date());
    const [abroad] = await seedFound(product, 1, {
      lead: { createdAt: new Date() },
      person: { ...LOOKED_UP, location: "Toronto, Canada" },
    });
    await prisma.signalGrade.updateMany({ data: { gradedAt: new Date() } });

    await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

    await prisma.lead.update({ where: { id: abroad?.id }, data: { status: "rejected" } });
    await expect(read()).resolves.toMatchObject({ leads: [{ id: abroad?.id }], status: "done" });
  });

  it("leaves out who turned out not to match the targeting", async () => {
    const product = await seedProduct({
      previewEndsAt: previewTimes.ended(),
      targetLocations: ["Germany"],
    });
    await seedSearch(product, new Date());
    const [abroad] = await seedFound(product, 1, {
      person: { ...LOOKED_UP, location: "Toronto, Canada" },
    });
    const [atHome] = await seedFound(product, 1, {
      lead: { createdAt: undefined },
      person: { ...LOOKED_UP, location: "Berlin, Germany" },
    });

    const preview = await read();

    expect(preview?.leads.map(({ id }) => id)).toEqual([atHome?.id]);
    expect(preview?.leads.map(({ id }) => id)).not.toContain(abroad?.id);
  });

  it("tells a search that found nobody from one that never ran, days later too", async () => {
    const previewEndsAt = endWhenStartedAgo(3 * time.ONE_DAY);
    const product = await seedProduct({ previewEndsAt });

    await expect(read()).resolves.toMatchObject({
      retryAt: previewEndsAt.toISOString(),
      status: "failed",
    });

    const queryId = await seedSearch(product, null);
    await expect(read()).resolves.toMatchObject({ retryAt: null, status: "failed" });

    await prisma.signalQuery.update({ where: { id: queryId }, data: { lastRunAt: new Date() } });
    await expect(read()).resolves.toMatchObject({ leads: [], retryAt: null, status: "done" });
  });

  it.each(["GET", "POST"])("lets only the owner %s it", async (method) => {
    await seedProduct({ previewEndsAt: previewTimes.searching() });

    await expectRefusal(
      await web(await seedUser(), method, pathOf()),
      httpStatus.NOT_FOUND,
      errors.NOT_FOUND,
    );
    await expectRefusal(
      await web(organization.admin, method, pathOf()),
      httpStatus.PAYMENT_REQUIRED,
      errors.ORGANIZATION_ACCESS_RESTRICTED,
    );

    await subscribePaying(organization.organizationId);
    await expectRefusal(
      await web(organization.admin, method, pathOf()),
      httpStatus.FORBIDDEN,
      errors.FORBIDDEN,
    );

    await endPlan(organization);
    await expectRefusal(
      await web(organization.owner, method, pathOf()),
      httpStatus.PAYMENT_REQUIRED,
      errors.ORGANIZATION_ACCESS_RESTRICTED,
    );
  });
});

describe("looking up the people of a preview (integration)", () => {
  const PHOTO = "https://media.context.dev/robin.png";

  function answerLookups(): Request[] {
    installFetchRoutes();
    answerImage(PHOTO);
    return answerFetch(PEOPLE_ENRICH_URL, () =>
      Response.json(
        {
          match: {
            status: "candidate",
            score: 95,
            person: {
              name: { full: "Robin Orbit" },
              avatar_url: PHOTO,
              location: { display: "Porto, Portugal" },
              current_role: { title: "Studio owner" },
            },
          },
        },
        { headers: { "X-Credits-Used": "20" } },
      ),
    );
  }

  async function seedNetworkLead(product: SeededProduct, profileUrl: string) {
    const isLinkedIn = profileUrl.startsWith("https://linkedin.com/");
    const signal = {
      authorName: "Robin Orbit",
      authorProfileUrl: profileUrl,
      source: isLinkedIn ? "linkedin" : "x",
    } as const;
    return seedLead(product, { lead: { personKey: profileUrl }, signal });
  }

  afterEach(() => {
    env.TREG_TOKEN = undefined;
    vi.unstubAllGlobals();
  });

  it("asks once about each of the first five, and shows their place and picture", async () => {
    const requests = answerLookups();
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const leads = [];

    for (const host of ["linkedin.com/in", "x.com"]) {
      for (const name of ["robin", "sam", "kim"]) {
        leads.push(await seedNetworkLead(product, `https://${host}/${name}`));
      }
    }

    await enrichAll(leads);

    expect(requests).toHaveLength(5);
    const preview = await read();
    expect(preview?.status).toBe("done");
    expect(preview?.leads.map(({ id }) => id)).toEqual(leads.slice(0, 5).map(({ id }) => id));

    for (const lead of preview?.leads ?? []) {
      expect(lead).toMatchObject({ location: "Porto, Portugal", role: "Studio owner" });
      expect(lead.photoUrl).toMatch(`${env.CDN_URL}/people/`);
    }

    const sixth = await repositories.lead.findById(leads[5]?.id ?? "");
    expect(sixth?.personId).toBeNull();
  });

  it.each([
    { shown: true, target: "United States" },
    { shown: false, target: "Germany" },
  ])(
    "reads the real job and the country of someone on X, wanted in $target: $shown",
    async ({ shown, target }) => {
      env.TREG_TOKEN = "treg-test-token";
      installFetchRoutes();
      const requests = answerFetch(PEOPLE_ENRICH_URL, () =>
        Response.json(
          {
            match: {
              status: "candidate",
              score: 88,
              person: {
                name: { full: "Robin Orbit" },
                location: {
                  display: "Redmond",
                  city: "Redmond",
                  region: "Washington",
                  country: "United States",
                  country_code: "USA",
                },
                current_role: {
                  title: "Member of the Board of Trustees",
                  organization: { name: "Lakeside School", domain: "lakeside.example" },
                },
                experience: [
                  "not a job",
                  {
                    title: "Member of the Board of Trustees",
                    organization: { name: "Lakeside School", domain: "lakeside.example" },
                    start_date: { year: 2025, month: 3 },
                    is_current: true,
                  },
                  {
                    title: "Operations Director",
                    organization: { name: "Orbit Inc.", domain: "orbit.example" },
                    start_date: { year: 2014, month: 2 },
                    is_current: true,
                  },
                ],
              },
            },
          },
          { headers: { "X-Credits-Used": "20" } },
        ),
      );
      answerFetch(COMPANY_URL, () =>
        Response.json(
          { output: { name: "Orbit Inc.", domain: "orbit.example" } },
          { headers: { "X-Treg-Cost-Micro": "3000" } },
        ),
      );
      const product = await seedProduct({
        previewEndsAt: previewTimes.searched(),
        targetLocations: [target],
      });
      await seedSearch(product, new Date());
      const lead = await seedLead(product, {
        grade: { gradedAt: new Date() },
        lead: { personKey: X_URL },
        signal: {
          authorName: "Robin Orbit",
          authorProfileUrl: X_URL,
          companyName: "Orbit",
          source: "x",
        },
      });

      await enrichAll([lead]);

      expect(requests).toHaveLength(1);
      await expect(requests[0]?.json()).resolves.toEqual({
        company: { name: "Orbit" },
        name: { first: "Robin", last: "Orbit" },
        social_urls: [X_URL],
      });
      await expect(prisma.company.count({ where: { domain: "lakeside.example" } })).resolves.toBe(
        0,
      );
      await expect(read()).resolves.toMatchObject({
        leads: shown
          ? [
              {
                id: lead.id,
                company: "Orbit Inc.",
                location: "Redmond, Washington, United States",
                role: "Operations Director",
              },
            ]
          : [],
      });
      await expect(repositories.lead.findById(lead.id)).resolves.toMatchObject({
        status: shown ? "new" : "hidden",
      });
    },
  );

  it.each([
    {
      ended: "found nobody for the profile",
      personKey: LINKEDIN_URL,
      answer: () => Response.json({ match: { status: "not_found", score: null, person: null } }),
    },
    {
      ended: "was refused",
      personKey: LINKEDIN_URL,
      answer: () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }),
    },
    { ended: "found nobody at the company", personKey: "company:orbit.example" },
  ])("shows a lead at once when its lookup $ended", async ({ answer, personKey }) => {
    installFetchRoutes();
    answerFetch(PEOPLE_SEARCH_URL, () => Response.json({ results: [] }));

    if (answer !== undefined) {
      answerFetch(PEOPLE_ENRICH_URL, answer);
    }

    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const lead = await seedLead(product, {
      grade: { gradedAt: new Date() },
      lead: { personKey },
      signal: { companyDomain: "orbit.example" },
    });

    await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

    await enrichAll([lead]);

    await expect(read()).resolves.toMatchObject({ leads: [{ id: lead.id }], status: "done" });
  });

  it.each([
    { personKey: LINKEDIN_URL, who: "a person" },
    { personKey: "https://linkedin.com/company/orbit", who: "a company" },
  ])(
    "asks nothing about $who once the money is spent, and shows them at once",
    async ({ personKey }) => {
      env.TREG_TOKEN = "treg-test-token";
      const requests = answerLookups();
      const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
      await seedSearch(product, new Date());
      await spendAll(product);
      const lead = await seedLead(product, {
        grade: { gradedAt: new Date() },
        lead: { personKey },
        signal: { authorProfileUrl: personKey, companyDomain: "orbit.example" },
      });
      await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

      await enrichAll([lead]);

      expect(requests).toEqual([]);
      await expect(costRows(product.id)).resolves.toHaveLength(1);
      await expect(read()).resolves.toMatchObject({
        leads: [{ id: lead.id, photoUrl: null }],
        status: "done",
      });
    },
  );
});

describe("the pictures of Reddit users in a preview (integration)", () => {
  const PHOTO = "https://styles.redditmedia.com/robin.png";
  const DEFAULT_PHOTO = "https://www.redditstatic.com/avatars/defaults/v2/avatar_default_1.png";
  const CHARGED = { headers: { "X-Credits-Used": "1" } };

  let personSearches: Request[][];

  async function seedRedditLead(product: SeededProduct, data: Partial<LeadSeed> = {}) {
    const profileUrl = data.lead?.personKey ?? REDDIT_URL;
    return seedLead(product, {
      grade: { gradedAt: new Date() },
      lead: { personKey: profileUrl },
      signal: { authorHandle: "robin", authorProfileUrl: profileUrl },
      ...data,
    });
  }

  beforeEach(() => {
    installFetchRoutes();
    personSearches = answerNoPersonSearch();
    answerImage(PHOTO);
  });

  afterEach(() => {
    expect(personSearches).toEqual([[], []]);
    env.TREG_TOKEN = undefined;
    vi.unstubAllGlobals();
  });

  it("are asked for once for each of the first five, who are shown before", async () => {
    const requests = answerFetch(SCRAPE_URL, () => redditUser({ avatar_url: PHOTO, bio: null }));
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const leads = [];

    for (const name of ["robin", "sam", "kim", "alex", "noor", "sixth"]) {
      leads.push(
        await seedRedditLead(product, { lead: { personKey: `https://reddit.com/user/${name}` } }),
      );
    }

    const firstFive = leads.slice(0, 5).map(({ id }) => ({ id }));
    await expect(read()).resolves.toMatchObject({
      leads: firstFive.map((lead) => ({ ...lead, photoUrl: null })),
      photosPending: true,
      status: "done",
    });

    await enrichAll(leads);
    await enrichAll(leads);

    expect(requests).toHaveLength(5);
    await expect(costRows(product.id)).resolves.toEqual(
      firstFive.map(() => ({
        costMicros: 2_000,
        operation: "preview:lead.reddit_profile",
        units: 1,
      })),
    );
    await expect(read()).resolves.toMatchObject({
      leads: firstFive.map((lead) => ({
        ...lead,
        photoUrl: expect.stringMatching(`^${env.CDN_URL}/people/`),
      })),
      photosPending: false,
      status: "done",
    });
  });

  it.each([
    { answer: () => redditUser({ avatar_url: DEFAULT_PHOTO }), what: "Reddit's own default" },
    { answer: () => redditUser({ icon: PHOTO }), what: "under another name" },
    { answer: () => redditUser({ avatar_url: "https://gone.example/a.png" }), what: "gone" },
    { answer: () => Response.json({ parsed: {} }, CHARGED), what: "in an unusable answer" },
  ])("are initials when the picture is $what, and are never paid for again", async ({ answer }) => {
    const requests = answerFetch(SCRAPE_URL, answer);
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const lead = await seedRedditLead(product);
    const shown = { leads: [{ id: lead.id, name: "robin", photoUrl: null }], status: "done" };

    await enrichAll([lead]);

    await expect(read()).resolves.toMatchObject({ ...shown, photosPending: false });

    await enrichAll([lead]);
    await subscribePaying(organization.organizationId);
    await enrichAll([lead]);

    expect(requests).toHaveLength(1);
    await expect(costRows(product.id)).resolves.toMatchObject([{ costMicros: 2_000 }]);
  });

  it.each([
    {
      answer: () =>
        Response.json(
          {
            html: { success: true, data: redditPage("800", "2024-03-11T00:00:00.000Z") },
            parsed: { success: false, error_code: "INTERNAL_ERROR" },
          },
          CHARGED,
        ),
      costMicros: 2_000,
      what: "a page that loads but is not parsed",
    },
    {
      answer: () => Response.json({ parsed: { success: false, error_code: "WEBSITE_BLOCKED" } }),
      costMicros: 4_000,
      what: "a failure without a price",
    },
    {
      answer: () => {
        throw new TypeError("connection lost");
      },
      costMicros: 4_000,
      what: "an answer that never comes",
    },
  ])(
    "are initials after $what, which is paid for once and read again only after payment",
    async ({ answer, costMicros }) => {
      const requests = answerFetch(SCRAPE_URL, answer);
      const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
      await seedSearch(product, new Date());
      const lead = await seedRedditLead(product);
      const personOf = async () => (await repositories.lead.findById(lead.id))?.person;

      await enrichAll([lead]);

      await expect(read()).resolves.toMatchObject({
        leads: [{ id: lead.id, name: "robin", photoUrl: null }],
        photosPending: false,
        status: "done",
      });
      await expect(personOf()).resolves.toMatchObject({ enrichedAt: null, redditKarma: null });

      await enrichAll([lead]);

      expect(requests).toHaveLength(1);
      await expect(costRows(product.id)).resolves.toMatchObject([{ costMicros }]);

      const paidRequests = answerFetch(SCRAPE_URL, () =>
        redditUser({ avatar_url: PHOTO, bio: "Fixes bikes", comment_karma: 340, post_karma: 120 }),
      );
      await subscribePaying(organization.organizationId);
      await enrichAll([lead]);

      expect(paidRequests).toHaveLength(1);
      await expect(personOf()).resolves.toMatchObject({
        avatarUrl: expect.stringContaining(`${env.CDN_URL}/people/`),
        enrichedAt: expect.any(Date),
        headline: "Fixes bikes",
        redditKarma: 460,
      });
    },
  );

  it("are asked for again after payment when the preview was refused at no cost", async () => {
    answerFetch(SCRAPE_URL, () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }));
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    const lead = await seedRedditLead(product);
    await enrichAll([lead]);
    await expect(read()).resolves.toMatchObject({
      leads: [{ id: lead.id, photoUrl: null }],
      status: "done",
    });

    const requests = answerFetch(SCRAPE_URL, () => redditUser({ avatar_url: PHOTO }));
    await subscribePaying(organization.organizationId);
    await enrichAll([lead]);

    expect(requests).toHaveLength(1);
    const { person } = (await repositories.lead.findById(lead.id)) ?? {};
    expect(person?.avatarUrl).toMatch(`${env.CDN_URL}/people/`);
  });

  it("come with a bio that makes room for the next lead when it has an excluded word", async () => {
    answerFetch(SCRAPE_URL, () => redditUser({ avatar_url: null, bio: "Recruiter for startups" }));
    const product = await seedProduct({
      exclusions: ["recruiter"],
      previewEndsAt: previewTimes.searched(),
    });
    await seedSearch(product, new Date());
    const recruiter = await seedRedditLead(product);
    const others = await seedFound(product, 4, { lead: { createdAt: undefined } });
    const next = await seedRedditLead(product, {
      lead: { personKey: "https://reddit.com/user/next" },
    });
    const idsOf = (leads: ReadonlyArray<{ id: string }>) => leads.map(({ id }) => ({ id }));
    await expect(read()).resolves.toMatchObject({ leads: idsOf([recruiter, ...others]) });
    sentJobs.length = 0;

    await enrichAll([recruiter]);

    await expect(read()).resolves.toMatchObject({ leads: idsOf([...others, next]) });
    expect(sentJobs).toEqual([{ type: "lead.enrich", leadId: next.id }]);
  });

  it("are not asked for while there is no money for them, which holds nobody back", async () => {
    const requests = answerFetch(SCRAPE_URL, () => redditUser({ avatar_url: PHOTO }));
    const product = await seedProduct({ previewEndsAt: previewTimes.searched() });
    await seedSearch(product, new Date());
    await spendAll(product);
    const lead = await seedRedditLead(product);

    await enrichAll([lead]);

    expect(requests).toEqual([]);
    const shown = { leads: [{ id: lead.id, photoUrl: null }], status: "done" };
    await expect(read()).resolves.toMatchObject({ ...shown, photosPending: true });

    const longAgo = new Date(Date.now() - time.ONE_MINUTE);
    await prisma.lead.updateMany({ data: { createdAt: longAgo } });
    await expect(read()).resolves.toMatchObject({ ...shown, photosPending: false });

    await prisma.providerUsage.deleteMany({ where: { productId: product.id } });
    await enrichAll([lead]);
    expect(requests).toHaveLength(1);
  });

  it("never hold back a lead whose company is looked up, before, during or after", async () => {
    const product = await seedProduct({
      previewEndsAt: previewTimes.searched(),
      targetLocations: ["Germany"],
    });
    await seedSearch(product, new Date());
    const lead = await seedRedditLead(product, {
      signal: {
        authorHandle: "robin",
        authorProfileUrl: REDDIT_URL,
        companyDomain: "orbit.example",
        companyName: "Orbit",
        kind: "job_change",
      },
    });
    env.TREG_TOKEN = "treg-test-token";
    answerFetch(COMPANY_URL, () =>
      Response.json(
        { output: { country: "Germany", domain: "orbit.example", name: "Orbit" } },
        { headers: { "X-Treg-Cost-Micro": "3000" } },
      ),
    );
    const shown = { leads: [{ id: lead.id }], status: "done" };
    const seenMeanwhile: unknown[] = [];
    routeFetch(SCRAPE_URL, async () => {
      seenMeanwhile.push(await read());
      return redditUser({ avatar_url: PHOTO });
    });

    await enrichAll([lead]);

    expect(seenMeanwhile).toMatchObject([shown]);
    await expect(read()).resolves.toMatchObject(shown);
  });

  it("do not make a shown lead wait for the employer its post names", async () => {
    answerFetch(SCRAPE_URL, () => redditUser({ avatar_url: PHOTO }));
    const product = await seedProduct({
      previewEndsAt: previewTimes.searched(),
      targetLocations: ["Germany"],
    });
    await seedSearch(product, new Date());
    const lead = await seedRedditLead(product, {
      signal: { authorProfileUrl: REDDIT_URL, companyName: "Orbit Labs" },
    });
    const shown = { leads: [{ id: lead.id }], status: "done" };
    await expect(read()).resolves.toMatchObject(shown);

    await enrichAll([lead]);

    await expect(read()).resolves.toMatchObject(shown);
  });
});

describe("rejecting a lead before payment (integration)", () => {
  it("rejects a lead of the preview with a reason, also days later, and takes it back", async () => {
    const product = await seedProduct({ previewEndsAt: endWhenStartedAgo(3 * time.ONE_DAY) });
    const [lead] = await seedFound(product, 1);
    const leadId = lead?.id ?? "";
    await prisma.person.updateMany({ data: { email: "robin@orbit.example" } });
    const locked = {
      companyDetails: null,
      contact: { email: null, suggestedProfileUrl: null },
      contactSearch: null,
      messages: [],
      profiles: { linkedin: null, reddit: null, x: null },
      signals: [],
    };

    const rejected = await decide("PUT", leadId);
    expect(LeadResponseSchema.parse(await rejected.json()).data).toMatchObject({
      ...locked,
      rejectionCode: "wrong_role",
      status: "rejected",
    });
    await expect(read()).resolves.toMatchObject({
      leads: [{ id: leadId, rejectionCode: "wrong_role", status: "rejected" }],
    });

    const undone = await decide("DELETE", leadId);
    expect(LeadResponseSchema.parse(await undone.json()).data).toMatchObject({
      ...locked,
      rejectionCode: null,
      status: "new",
    });
    expect(sentJobs.map(({ type }) => type)).not.toContain("lead.enrich");
  });

  it("lets a rejection lower similar leads, and an undo raise them again, at no cost", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.ended() });
    const role = { person: { ...LOOKED_UP, role: "Consultant" } };
    const [first, second, similar] = await seedFound(product, 3, role);
    await prisma.signalGrade.updateMany({
      where: { leadId: similar?.id },
      data: { filterReason: "like_rejected", fit: 80, gradedAt: new Date(), intent: 90, score: 78 },
    });
    await decide("PUT", first?.id ?? "");
    await decide("PUT", second?.id ?? "");

    await decide("DELETE", first?.id ?? "");
    await deliverJobs(sentJobs.splice(0));

    await expect(repositories.lead.findById(similar?.id ?? "")).resolves.toMatchObject({
      topScore: 86,
    });
    await expect(prisma.providerUsage.count({ where: { productId: product.id } })).resolves.toBe(0);
  });

  it.each(["PUT", "DELETE"] as const)(
    "refuses to %s for a lead outside the preview, another person and an ended plan",
    async (method) => {
      const locked = [httpStatus.PAYMENT_REQUIRED, errors.ORGANIZATION_ACCESS_RESTRICTED] as const;
      const product = await seedProduct({ previewEndsAt: previewTimes.ended() });
      const leads = await seedFound(product, 6);
      const [inPreview = "", sixth = ""] = [leads[0]?.id, leads[5]?.id];

      await expectRefusal(await decide(method, sixth), ...locked);
      await expectRefusal(await decide(method, randomUUID()), ...locked);
      await expectRefusal(await decide(method, inPreview, organization.admin), ...locked);
      await expectRefusal(
        await decide(method, inPreview, await seedUser()),
        httpStatus.NOT_FOUND,
        errors.NOT_FOUND,
      );

      await prisma.product.update({ where: { id: product.id }, data: { previewEndsAt: null } });
      await expectRefusal(await decide(method, inPreview), ...locked);

      await prisma.product.update({
        where: { id: product.id },
        data: { previewEndsAt: previewTimes.searching() },
      });
      await subscribePaying(organization.organizationId);
      await endPlan(organization);
      await expectRefusal(await decide(method, inPreview), ...locked);

      const statuses = await prisma.lead.findMany({ select: { status: true } });
      expect(new Set(statuses.map(({ status }) => status))).toEqual(new Set(["new"]));
    },
  );
});

describe("rejecting a lead before payment for another reason (integration)", () => {
  const reject = async (leadId: string) =>
    web(organization.owner, "PUT", pathOf(`leads/${leadId}/rejection`), {
      note: "A student",
      reason: "other",
    });

  it("keeps the text of a lead in the preview, and refuses it for one outside", async () => {
    const product = await seedProduct({ previewEndsAt: previewTimes.ended() });
    const leads = await seedFound(product, 6);
    const [inPreview = "", sixth = ""] = [leads[0]?.id, leads[5]?.id];

    expect((await reject(inPreview)).status).toBe(httpStatus.OK);
    const preview = await read();
    expect(preview?.leads[0]).toMatchObject({
      rejectionCode: null,
      rejectionReason: "A student",
      status: "rejected",
    });
    await expectRefusal(
      await reject(sixth),
      httpStatus.PAYMENT_REQUIRED,
      errors.ORGANIZATION_ACCESS_RESTRICTED,
    );
  });
});

describe("a preview whose leads wait for their grades (integration)", () => {
  async function seedUnlinked() {
    const product = await seedProduct({ previewEndsAt: previewTimes.searching() });
    await seedSearch(product, new Date());

    return seedFound(product, 5, {
      grade: { gradedAt: new Date(), leadId: null, whyNow: "Waits weeks for payment" },
      lead: { createdAt: new Date() },
    });
  }

  it("shows the leads only once their reasons can be read, and searches until then", async () => {
    const leads = await seedUnlinked();

    await expect(read()).resolves.toMatchObject({ leads: [], status: "searching" });

    for (const { id, topSignalId } of leads) {
      await prisma.signalGrade.updateMany({
        where: { signalId: topSignalId ?? "" },
        data: { leadId: id },
      });
    }

    await expect(read()).resolves.toMatchObject({
      leads: leads.map(() => ({ whyNow: "Waits weeks for payment" })),
      status: "done",
    });
  });

  it("ends after a minute with the leads whose grades were never linked", async () => {
    const leads = await seedUnlinked();
    await prisma.lead.updateMany({
      data: { createdAt: new Date(Date.now() - time.ONE_MINUTE) },
    });

    await expect(read()).resolves.toMatchObject({
      leads: leads.map(() => ({ whyNow: null })),
      status: "done",
    });
  });
});
