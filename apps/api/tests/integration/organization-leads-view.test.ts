import type { SignalSource } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import {
  LeadListResponseSchema,
  LeadResponseSchema,
  type LeadActivity,
  type LeadStatus,
} from "@huglead/shared/dtos";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshStaleLeadKeys } from "../../src/engine/refresh-lead-keys.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { addCampaign, createProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { seedLead, seedLeads, type LeadSeed } from "../helpers/engine-leads.js";
import { phraseQuery, resetEngine, type Subscriber } from "../helpers/engine-source.js";
import {
  removeSeededOrganizations,
  seedPaidOrganization,
  type OrganizationRoster,
} from "../helpers/organization-roster.js";
import { sessionClient } from "../helpers/session-client.js";

interface NamedSeed extends LeadSeed {
  name: string;
}

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);
const PAGE_SIZE = 25;

let organization: OrganizationRoster;
let stranger: OrganizationRoster;
let product: Subscriber;
let strangerProduct: Subscriber;

async function seedProduct({ organizationId }: OrganizationRoster): Promise<Subscriber> {
  return createProduct({
    organizationId,
    url: `https://${organizationId}.example`,
    name: "Acme",
    status: "ready",
    competitors: [],
    painPoints: [],
    exclusions: [],
  });
}

async function request(params: Record<string, string>) {
  const search = new URLSearchParams(params).toString();
  return web(
    organization.member,
    "GET",
    `/organizations/${organization.organizationId}/leads?${search}`,
  );
}

async function list(params: Record<string, string> = {}) {
  const response = await request(params);
  expect(response.status).toBe(httpStatus.OK);

  return LeadListResponseSchema.parse(await response.json()).data;
}

async function namesFor(params: Record<string, string>): Promise<string[]> {
  return (await list(params)).leads.map(({ name }) => name);
}

async function seedNamed(leads: readonly NamedSeed[], owner: Subscriber = product): Promise<void> {
  for (const [index, { lead, name, person, ...rest }] of leads.entries()) {
    const createdAt = new Date(Date.now() - index * time.ONE_HOUR);
    await seedLead(owner, {
      ...rest,
      lead: { createdAt, status: "ready", ...lead },
      person: { name, ...person },
    });
  }

  await refreshStaleLeadKeys();
}

async function addSignal(name: string, source: SignalSource): Promise<void> {
  const { id: leadId } = await prisma.lead.findFirstOrThrow({ where: { person: { name } } });
  const signal = await prisma.signal.create({
    data: {
      externalId: randomUUID(),
      kind: "asking",
      postedAt: new Date(),
      source,
      text: "Another invented post",
      url: "https://posts.example/1",
    },
  });
  await prisma.signalGrade.create({
    data: {
      leadId,
      organizationId: product.organizationId,
      campaignId: product.id,
      productId: product.id,
      score: 70,
      signalId: signal.id,
    },
  });
}

beforeEach(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.company.deleteMany();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedProduct(organization);
  strangerProduct = await seedProduct(stranger);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

describe("searching an organization's leads (integration)", () => {
  it.each([
    ["ugur", ["Uğur Karaman"]],
    ["  UĞUR   kara", ["Uğur Karaman"]],
    ["operations dir", ["Uğur Karaman"]],
    ["bakes at", ["Robin Vale"]],
    ["nova", ["Ada_100%"]],
    ["%", ["Ada_100%"]],
    ["_", ["Ada_100%"]],
    ["o'neil", ["Robin Vale"]],
    ["🔥", ["Robin Vale"]],
    ["vale bakes", []],
    ["' OR 1=1 --", []],
    [" ", ["Uğur Karaman", "Robin Vale", "Ada_100%"]],
  ])("finds for %j the leads whose name, position, bio or company has it", async (q, names) => {
    await seedNamed([
      { name: "Uğur Karaman", person: { headline: "Not shown", role: "Operations Director" } },
      { name: "Robin Vale", person: { company: "O'Neil 🔥", headline: "Bakes at night" } },
      { name: "Ada_100%", person: { company: "Nova" } },
    ]);

    await expect(namesFor({ q })).resolves.toEqual(names);
  });

  it("never finds a lead of another organization", async () => {
    await seedNamed([{ name: "Robin Vale" }]);
    await seedNamed([{ name: "Robin Stranger", signal: { source: "x" } }], strangerProduct);

    await expect(namesFor({ q: "robin" })).resolves.toEqual(["Robin Vale"]);
    await expect(namesFor({ score: "1,2,3", source: "x" })).resolves.toEqual([]);
    await expect(list({ q: "stranger" })).resolves.toMatchObject({ leads: [], total: 0 });
  });
});

describe("filtering an organization's leads (integration)", () => {
  async function seedFilterable(): Promise<void> {
    await seedNamed([
      { name: "Low", lead: { topScore: 62 }, signal: { source: "linkedin" } },
      { name: "Below", lead: { topScore: 79 }, signal: { source: "x" } },
      { name: "Good", lead: { topScore: 80 } },
      { name: "Better", lead: { status: "contacted", topScore: 89 }, signal: { source: "web" } },
      { name: "Strong", lead: { status: "rejected", topScore: 90 }, signal: { source: "x" } },
    ]);
    await addSignal("Good", "linkedin");
  }

  it.each([
    [{ status: "contacted,rejected" }, ["Strong", "Better"]],
    [{ score: "1" }, ["Below", "Low"]],
    [{ score: "2" }, ["Better", "Good"]],
    [{ score: "3", status: "rejected" }, ["Strong"]],
    [{ score: "1,2" }, ["Better", "Good", "Below", "Low"]],
    [{ source: "linkedin" }, ["Good", "Low"]],
    [{ source: "reddit,web" }, ["Better", "Good"]],
    [{ score: "1", source: "x,linkedin", q: "o" }, ["Below", "Low"]],
  ])("shows for %j the leads that fit every filter", async (params, names) => {
    await seedFilterable();

    await expect(namesFor(params)).resolves.toEqual(names);
  });

  it("counts for the tabs what fits the search and filters, whichever status is open", async () => {
    await seedFilterable();
    const none: Record<LeadStatus, number> = {
      new: 0,
      ready: 0,
      contacted: 0,
      replied: 0,
      meeting: 0,
      won: 0,
      rejected: 0,
      hidden: 0,
    };
    const counts = { ...none, contacted: 1, ready: 3, rejected: 1 };

    await expect(list()).resolves.toMatchObject({ counts, matching: counts, total: 4 });
    await expect(list({ source: "x", status: "ready" })).resolves.toMatchObject({
      counts,
      matching: { ...none, ready: 1, rejected: 1 },
      total: 1,
    });
  });

  it.each<Record<string, string>>([
    { status: "ready,lost" },
    { score: "4" },
    { campaign: "Dental clinics" },
    { source: "email" },
    { sort: "topScore; DROP TABLE lead" },
    { dir: "up" },
    { q: "a".repeat(101) },
  ])("refuses %j", async (params) => {
    expect((await request(params)).status).toBe(httpStatus.BAD_REQUEST);
  });
});

describe("the campaigns of an organization's leads (integration)", () => {
  let second: Subscriber;

  async function pause(...campaigns: Subscriber[]): Promise<void> {
    await prisma.campaign.updateMany({
      where: { id: { in: campaigns.map(({ campaignId }) => campaignId) } },
      data: { status: "paused" },
    });
  }

  beforeEach(async () => {
    second = await addCampaign(product, { name: "Dental clinics" });
  });

  it("names every campaign, and the one of each lead", async () => {
    const [ofFirst, ofSecond] = [
      { id: product.id, name: "Main campaign" },
      { id: second.campaignId, name: "Dental clinics" },
    ];
    await seedNamed([{ name: "First" }]);
    await seedNamed([{ name: "Second" }], second);
    await seedNamed([{ name: "Older" }]);
    await prisma.lead.updateMany({
      where: { person: { name: "Older" } },
      data: { campaignId: null },
    });

    const { campaigns, leads } = await list();

    expect(campaigns).toEqual([ofFirst, ofSecond]);
    expect(Object.fromEntries(leads.map(({ campaign, name }) => [name, campaign]))).toEqual({
      First: ofFirst,
      Older: ofFirst,
      Second: ofSecond,
    });
  });

  it("still lists a lead whose campaign was added while the list was read", async () => {
    await seedNamed([{ name: "Second" }], second);
    const [first] = await repositories.campaign.listByOrganizationId(product.organizationId);
    assert.ok(first !== undefined);
    vi.spyOn(repositories.campaign, "listByOrganizationId").mockResolvedValueOnce([first]);

    await expect(list()).resolves.toMatchObject({
      campaigns: [{ id: product.id }],
      leads: [{ campaign: { id: second.campaignId, name: "" }, name: "Second" }],
    });
  });

  it("shows the leads of the chosen campaigns, and still counts every lead", async () => {
    await seedNamed([{ name: "First" }]);
    await seedNamed([{ name: "Second" }, { name: "Third", lead: { status: "won" } }], second);

    const shown = await list({ campaign: second.campaignId });

    expect(shown.leads.map(({ name }) => name).toSorted()).toEqual(["Second", "Third"]);
    expect(shown).toMatchObject({
      counts: { ready: 2, won: 1 },
      matching: { ready: 1, won: 1 },
      total: 2,
    });
    await expect(
      namesFor({ campaign: `${second.campaignId},${product.id}`, status: "ready" }),
    ).resolves.toHaveLength(2);
    await expect(list({ campaign: randomUUID() })).resolves.toMatchObject({ leads: [], total: 0 });
  });

  it("shows a post that two campaigns graded once, with the reason of the lead's campaign", async () => {
    const { id: leadId, topSignalId } = await seedLead(second, {
      grade: { kind: "complaining", whyNow: "Books by phone" },
    });
    await prisma.signalGrade.create({
      data: {
        campaignId: product.id,
        kind: "asking",
        leadId,
        organizationId: product.organizationId,
        productId: product.id,
        score: 95,
        signalId: String(topSignalId),
        whyNow: "Chases invoices",
      },
    });

    const { leads } = await list();
    const response = await web(
      organization.member,
      "GET",
      `/organizations/${organization.organizationId}/leads/${leadId}`,
    );
    const { data: lead } = LeadResponseSchema.parse(await response.json());

    expect(leads).toMatchObject([
      { signal: { kind: "complaining" }, signalCount: 1, whyNow: "Books by phone" },
    ]);
    expect(lead).toMatchObject({
      campaign: { id: second.campaignId, name: "Dental clinics" },
      signals: [{ id: topSignalId, kind: "complaining", whyNow: "Books by phone" }],
      whyNow: "Books by phone",
    });
    expect(lead.signals).toHaveLength(1);
  });

  it.each<{ activity: LeadActivity; state: string; paused: () => Subscriber[] }>([
    { activity: "searching", state: "no campaign is paused", paused: () => [] },
    { activity: "searching", state: "the other is paused", paused: () => [product] },
    { activity: "watching", state: "the one that just started is paused", paused: () => [second] },
    { activity: "paused", state: "every campaign is paused", paused: () => [product, second] },
  ])("says $activity while $state", async ({ activity, paused }) => {
    await subscribeProduct(phraseQuery(second, "missed calls"), new Date());

    await pause(...paused());

    await expect(list()).resolves.toMatchObject({ activity });
  });
});

describe("sorting an organization's leads (integration)", () => {
  it.each([
    ["score", "desc", "asc", ["Ömer", "Zoe", "ada"]],
    ["found", "desc", "asc", ["ada", "Ömer", "Zoe"]],
    ["contact", "asc", "desc", ["ada", "Ömer", "Zoe"]],
    ["signal", "asc", "desc", ["Zoe", "ada", "Ömer"]],
    ["status", "asc", "desc", ["Ömer", "ada", "Zoe"]],
  ])("sorts by %s, %s unless asked for %s", async (sort, first, other, names) => {
    await seedNamed([
      {
        name: "ada",
        grade: { kind: "engaging" },
        lead: { status: "contacted", topScore: 70 },
        signal: { kind: "asking" },
      },
      { name: "Ömer", lead: { topScore: 95 }, signal: { kind: "launch" } },
      { name: "Zoe", lead: { status: "won", topScore: 85 }, signal: { kind: "complaining" } },
    ]);

    await expect(namesFor({ sort })).resolves.toEqual(names);
    await expect(namesFor({ dir: first, sort })).resolves.toEqual(names);
    await expect(namesFor({ dir: other, sort })).resolves.toEqual(names.toReversed());
  });

  it("puts leads without a company last in both directions, and equal ones newest first", async () => {
    await seedNamed([
      { name: "None" },
      { name: "Newer", person: { company: "Éclair" } },
      { name: "Older", person: { company: "eclair" } },
      { name: "Last", person: { company: "Zebra" } },
    ]);

    await expect(namesFor({ sort: "company" })).resolves.toEqual([
      "Newer",
      "Older",
      "Last",
      "None",
    ]);
    await expect(namesFor({ dir: "desc", sort: "company" })).resolves.toEqual([
      "Last",
      "Newer",
      "Older",
      "None",
    ]);
  });

  it("shows every lead on exactly one page of a sort where all are equal", async () => {
    await seedLeads(product, PAGE_SIZE + 3, "ready");
    await refreshStaleLeadKeys();

    const pages = [
      await list({ q: "lead", sort: "contact" }),
      await list({ page: "9", q: "lead", sort: "contact" }),
    ];

    expect(pages.map(({ page, total }) => ({ page, total }))).toEqual([
      { page: 1, total: PAGE_SIZE + 3 },
      { page: 2, total: PAGE_SIZE + 3 },
    ]);
    expect(new Set(pages.flatMap(({ leads }) => leads.map(({ id }) => id))).size).toBe(
      PAGE_SIZE + 3,
    );
  });
});

describe("the names leads are searched and sorted by (integration)", () => {
  it("follows a person or company that another lookup names", async () => {
    const domain = "nova.example";
    const company = await prisma.company.create({ data: { domain } });
    await seedNamed([
      { name: "Robin Vale" },
      { name: "Ada Orr", signal: { companyDomain: domain, kind: "job_change" } },
    ]);
    await expect(namesFor({ q: "vale" })).resolves.toEqual(["Robin Vale"]);
    await expect(namesFor({ q: domain })).resolves.toEqual(["Ada Orr"]);

    await prisma.person.updateMany({
      data: { name: "Robin Orbit" },
      where: { name: "Robin Vale" },
    });
    await prisma.company.update({ data: { name: "Nova Labs" }, where: { id: company.id } });
    await refreshStaleLeadKeys();

    await expect(namesFor({ q: "vale" })).resolves.toEqual([]);
    await expect(namesFor({ q: "orbit" })).resolves.toEqual(["Robin Orbit"]);
    await expect(namesFor({ q: "nova labs" })).resolves.toEqual(["Ada Orr"]);
  });

  it("follow a rename that lands while the keys are rebuilt from the next tick on, and settle then", async () => {
    const now = Date.now();
    vi.useFakeTimers({ now, toFake: ["Date"] });
    await seedNamed([{ name: "Robin Vale" }, { name: "Mika Orr" }]);
    const { id } = await prisma.lead.findFirstOrThrow({
      where: { person: { name: "Robin Vale" } },
    });
    const save = repositories.lead.saveKeys.bind(repositories.lead);
    const saving = vi.spyOn(repositories.lead, "saveKeys");
    const rebuiltAt = async (minutes: number): Promise<string[]> => {
      vi.setSystemTime(now + minutes * time.ONE_MINUTE);
      saving.mockClear();
      await refreshStaleLeadKeys();
      return saving.mock.calls.flatMap(([leads]) => leads.map((lead) => lead.id));
    };
    await prisma.lead.updateMany({ data: { keysVersion: null } });
    saving.mockImplementationOnce(async (...keys) => {
      const renamed = await web(
        organization.member,
        "PATCH",
        `/organizations/${organization.organizationId}/leads/${id}/contact`,
        { name: "Ada Comet" },
      );
      expect(renamed.status).toBe(httpStatus.OK);
      await save(...keys);
    });

    await rebuiltAt(5);
    await expect(namesFor({ q: "comet" })).resolves.toEqual([]);

    await expect(rebuiltAt(10)).resolves.toContain(id);
    await expect(namesFor({ q: "comet" })).resolves.toEqual(["Ada Comet"]);
    await expect(namesFor({ q: "vale" })).resolves.toEqual([]);
    await expect(namesFor({ sort: "contact" })).resolves.toEqual(["Ada Comet", "Mika Orr"]);

    await expect(rebuiltAt(15)).resolves.toEqual([]);
  });

  it("follow the headline of a lead looked up before, whose keys an older version wrote", async () => {
    const longAgo = new Date(Date.now() - time.ONE_DAY);
    await seedNamed([
      { name: "Ada Orr", person: { company: "Tern", role: "Owner" } },
      {
        lead: { personKey: "https://linkedin.com/in/robin-vale" },
        name: "Robin Vale",
        person: { enrichedAt: longAgo, headline: "Founder of Orbit", location: "Lisbon" },
      },
    ]);
    const robin = { person: { name: "Robin Vale" } };
    await prisma.person.updateMany({ data: { updatedAt: longAgo } });
    await prisma.lead.updateMany({
      data: {
        companyKey: null,
        keysAt: new Date(),
        keysVersion: null,
        searchKey: "robin vale\nfounder of orbit",
      },
      where: robin,
    });
    await expect(namesFor({ sort: "company" })).resolves.toEqual(["Ada Orr", "Robin Vale"]);

    await refreshStaleLeadKeys();

    await expect(namesFor({ sort: "company" })).resolves.toEqual(["Robin Vale", "Ada Orr"]);
    await expect(prisma.lead.findFirstOrThrow({ where: robin })).resolves.toMatchObject({
      companyKey: "orbit",
      searchKey: "robin vale\nfounder\norbit",
    });
    expect(sentJobs).toEqual([]);
    await expect(prisma.providerUsage.count()).resolves.toBe(0);
  });
});
