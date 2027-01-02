import { errors, httpStatus, time } from "@huglead/shared/constants";
import {
  LeadCountResponseSchema,
  LeadListResponseSchema,
  LeadResponseSchema,
  type LeadActivity,
  type LeadStatus,
} from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import {
  deliverDraft,
  seedLead,
  seedLeads,
  seedTemplates,
  written,
  type LeadSeed,
} from "../helpers/engine-leads.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { serveWriter, writes } from "../helpers/lead-writer.js";
import {
  endPlan,
  removeSeededOrganizations,
  seedPaidOrganization,
  type OrganizationRoster,
} from "../helpers/organization-roster.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

interface LeadCall {
  body?: object;
  method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT";
  rest: string;
}

const { mockGetSession } = vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
  return { mockGetSession: vi.fn<() => Promise<unknown>>() };
});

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
const LOGO_URL = "https://cdn.huglead.com/companies/orbit/logo.png";
const PHOTO_URL = "https://cdn.huglead.com/people/robin/photo.jpg";
const LEAD_CALLS: readonly LeadCall[] = [
  { method: "GET", rest: "" },
  { body: {}, method: "POST", rest: "/opened" },
  { body: { retry: true }, method: "POST", rest: "/opened" },
  { body: { channel: "direct" }, method: "PUT", rest: "/sent" },
  { body: { text: "My own words" }, method: "PUT", rest: "/sent" },
  { method: "DELETE", rest: "/sent" },
  { body: { reason: null }, method: "PUT", rest: "/rejection" },
  { method: "DELETE", rest: "/rejection" },
  { body: { status: "contacted" }, method: "PUT", rest: "/status" },
  { body: { status: "ready" }, method: "PUT", rest: "/status" },
  { body: { status: "rejected" }, method: "PUT", rest: "/status" },
  { body: { email: "robin@orbit.example" }, method: "PATCH", rest: "/contact" },
  { body: { linkedinUrl: "robin-orbit" }, method: "POST", rest: "/contact-lookup" },
  { method: "DELETE", rest: "/contact-lookup" },
];
const NO_LEADS: Record<LeadStatus, number> = {
  new: 0,
  ready: 0,
  contacted: 0,
  replied: 0,
  meeting: 0,
  won: 0,
  rejected: 0,
  hidden: 0,
};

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

function leadsPath({ organizationId }: OrganizationRoster, rest = ""): string {
  return `/organizations/${organizationId}/leads${rest}`;
}

async function readList(query = "", user: SessionTestUser = organization.member) {
  const response = await web(user, "GET", leadsPath(organization, query));
  expect(response.status).toBe(httpStatus.OK);

  return LeadListResponseSchema.parse(await response.json()).data;
}

async function readLead(leadId: string) {
  const response = await web(organization.member, "GET", leadsPath(organization, `/${leadId}`));
  expect(response.status).toBe(httpStatus.OK);

  return LeadResponseSchema.parse(await response.json()).data;
}

async function openLead(leadId: string, body: object = {}, user = organization.member) {
  const path = leadsPath(organization, `/${leadId}/opened`);
  return answeredLead(await web(user, "POST", path, body));
}

async function putSent(leadId: string, body: object, user = organization.member) {
  return web(user, "PUT", leadsPath(organization, `/${leadId}/sent`), body);
}

async function markSent(leadId: string, channel: string, user = organization.member) {
  return putSent(leadId, { channel }, user);
}

async function useTemplate(text: string) {
  const path = `/organizations/${organization.organizationId}/messages`;
  const response = await web(organization.admin, "PUT", path, { mode: "template", text });
  expect(response.status).toBe(httpStatus.OK);
}

async function changeRejection(leadId: string, reason: unknown, user = organization.member) {
  return web(user, "PUT", leadsPath(organization, `/${leadId}/rejection`), { reason });
}

async function undo(leadId: string, what: "rejection" | "sent", user = organization.member) {
  return web(user, "DELETE", leadsPath(organization, `/${leadId}/${what}`));
}

async function answeredLead(response: Response) {
  expect(response.status).toBe(httpStatus.OK);
  return LeadResponseSchema.parse(await response.json()).data;
}

async function eventsOf(leadId: string) {
  const events = await prisma.leadEvent.findMany({
    where: { leadId },
    orderBy: { createdAt: "asc" },
  });

  return events.map(({ type }) => type);
}

async function refusal(response: Response) {
  return { status: response.status, body: await response.json() };
}

function refused(status: number, message: string) {
  return { status, body: expect.objectContaining({ success: false, message }) };
}

beforeEach(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedProduct(organization);
  await seedTemplates(product);
  strangerProduct = await seedProduct(stranger);
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("listing an organization's leads (integration)", () => {
  it("gives any member the leads best first, with what is known about each", async () => {
    const orbit = await prisma.company.create({
      data: {
        domain: `${randomUUID()}.example`,
        enrichedAt: new Date(),
        logoUrl: LOGO_URL,
        name: "Orbit Labs",
      },
    });
    const best = await seedLead(product, {
      lead: { topScore: 95, status: "ready" },
      person: {
        avatarUrl: PHOTO_URL,
        companyId: orbit.id,
        name: "Robin Orbit",
        role: "Head of Ops",
      },
      grade: { kind: "complaining", whyNow: "Their tool lost data" },
    });
    await prisma.signalGrade.create({
      data: {
        leadId: best.id,
        organizationId: organization.organizationId,
        campaignId: product.id,
        productId: product.id,
        score: 70,
        signalId: (
          await prisma.signal.create({
            data: {
              externalId: randomUUID(),
              kind: "asking",
              postedAt: new Date(),
              source: "x",
              text: "Another invented post",
              url: "https://x.com/robin/status/1",
            },
          })
        ).id,
      },
    });
    const unknown = await seedLead(product, { signal: null });

    await expect(readList()).resolves.toEqual({
      activity: "watching",
      campaigns: [{ id: product.id, name: "Main campaign" }],
      setupIssue: null,
      counts: { ...NO_LEADS, new: 1, ready: 1 },
      matching: { ...NO_LEADS, new: 1, ready: 1 },
      page: 1,
      pageSize: PAGE_SIZE,
      total: 2,
      leads: [
        {
          id: best.id,
          campaign: { id: product.id, name: "Main campaign" },
          status: "ready",
          score: 95,
          foundAt: best.createdAt.toISOString(),
          name: "Robin Orbit",
          photoUrl: PHOTO_URL,
          role: "Head of Ops",
          company: "Orbit Labs",
          companyLogoUrl: LOGO_URL,
          hasPerson: true,
          whyNow: "Their tool lost data",
          rejectionCode: null,
          rejectionReason: null,
          lacksMessage: false,
          signal: { kind: "complaining", source: "reddit" },
          signalCount: 2,
        },
        {
          id: unknown.id,
          campaign: { id: product.id, name: "Main campaign" },
          status: "new",
          score: 80,
          foundAt: unknown.createdAt.toISOString(),
          name: "Unnamed lead",
          photoUrl: null,
          role: null,
          company: null,
          companyLogoUrl: null,
          hasPerson: false,
          whyNow: null,
          rejectionCode: null,
          rejectionReason: null,
          lacksMessage: false,
          signal: null,
          signalCount: 0,
        },
      ],
    });
    await prisma.company.delete({ where: { id: orbit.id } });
  });

  it("names a lead nobody looked up by what the post shows, and never invents a company", async () => {
    await seedLead(product, {
      signal: { authorName: null, authorHandle: "robin_o", authorHeadline: "Ops at a studio" },
    });

    const { leads } = await readList();

    expect(leads).toMatchObject([{ name: "robin_o", role: "Ops at a studio", company: null }]);
  });

  it.each([
    [
      "the bio when no position is known",
      { headline: "Builds orbit.example" },
      "Builds orbit.example",
    ],
    ["the position before the bio", { headline: "A bio", role: "Head of Ops" }, "Head of Ops"],
    ["what the post says without its short link", {}, "Ops at a studio"],
  ])("puts under a name %s", async (_case, person, role) => {
    await seedLead(product, {
      person,
      signal: { authorHeadline: "Ops at https://t.co/abc123 a studio" },
    });

    await expect(readList()).resolves.toMatchObject({ leads: [{ role }] });
  });

  it.each([
    {
      known: "a page without a company",
      name: "Page on news.orbit.example",
      signal: { source: "web", url: "https://www.news.orbit.example/opening" },
      personKey: "https://news.orbit.example/opening",
      hasPerson: false,
    },
    {
      known: "a company's website",
      name: "nova.example",
      signal: { companyDomain: "nova.example", kind: "job_change", source: "web" },
      personKey: "nova.example",
      hasPerson: false,
    },
    {
      known: "a LinkedIn job of a company nobody could look up",
      name: "Nova",
      signal: { companyName: "Nova", kind: "hiring", source: "linkedin" },
      personKey: "signal:7d1c2a5e-3f0b-4a86-9a51-0c6de1f2b7a4",
      hasPerson: false,
    },
    {
      known: "a post without an author",
      name: "Someone on Reddit",
      signal: { source: "reddit" },
      personKey: "a post nobody signed",
      hasPerson: true,
    },
  ] as const)("calls a lead $name when all it has is $known", async (lead) => {
    await seedLead(product, {
      lead: { personKey: lead.personKey, status: "ready" },
      signal: { authorHandle: null, authorHeadline: null, authorName: null, ...lead.signal },
    });

    await expect(readList()).resolves.toMatchObject({
      leads: [{ name: lead.name, hasPerson: lead.hasPerson }],
    });
  });

  it.each([
    { company: "Nova", companyName: "Nova", known: "the new employer's name" },
    { company: "Orbit", companyName: null, known: "nothing about the new employer" },
  ])("shows $company after a job change that tells $known", async ({ company, companyName }) => {
    await seedLead(product, {
      person: { company: "Orbit" },
      signal: { companyDomain: null, companyName, kind: "job_change" },
    });

    await expect(readList()).resolves.toMatchObject({ leads: [{ company }] });
  });

  it("leaves rejected and hidden leads out unless they are asked for, and counts every status", async () => {
    await seedLeads(product, 2, "ready");
    await seedLeads(product, 1, "contacted");
    await seedLeads(product, 3, "rejected");
    await seedLeads(product, 2, "hidden");
    const counts = { ...NO_LEADS, ready: 2, contacted: 1, rejected: 3, hidden: 2 };

    const statusesOf = async (query: string) => {
      const list = await readList(query);
      expect(list.counts).toEqual(counts);
      return { total: list.total, statuses: list.leads.map(({ status }) => status).toSorted() };
    };

    await expect(statusesOf("")).resolves.toEqual({
      total: 3,
      statuses: ["contacted", "ready", "ready"],
    });
    await expect(statusesOf("?status=rejected")).resolves.toEqual({
      total: 3,
      statuses: ["rejected", "rejected", "rejected"],
    });
    await expect(statusesOf("?status=hidden")).resolves.toEqual({
      total: 2,
      statuses: ["hidden", "hidden"],
    });
    await expect(statusesOf("?status=won")).resolves.toEqual({ total: 0, statuses: [] });
  });

  it("gives every lead on exactly one page, and the last page past the end", async () => {
    await seedLeads(product, PAGE_SIZE + 3, "ready");

    const first = await readList();
    const second = await readList("?page=2");
    const beyond = await readList("?page=9");

    expect([first.page, second.page, beyond.page]).toEqual([1, 2, 2]);
    expect([first.total, second.total]).toEqual([PAGE_SIZE + 3, PAGE_SIZE + 3]);
    expect(second.leads).toHaveLength(3);
    expect(beyond.leads).toEqual(second.leads);
    expect(new Set([...first.leads, ...second.leads].map(({ id }) => id)).size).toBe(PAGE_SIZE + 3);
  });

  it.each<{ activity: LeadActivity; state: string; change: () => Promise<unknown> }>([
    {
      activity: "not_described",
      state: "no product",
      change: async () => prisma.product.delete({ where: { id: product.id } }),
    },
    {
      activity: "reading_website",
      state: "a website being read",
      change: async () =>
        prisma.product.update({ where: { id: product.id }, data: { status: "building" } }),
    },
    {
      activity: "needs_description",
      state: "a website that said too little",
      change: async () =>
        prisma.product.update({ where: { id: product.id }, data: { status: "needs_description" } }),
    },
    {
      activity: "paused",
      state: "a paused product",
      change: async () =>
        prisma.product.update({ where: { id: product.id }, data: { status: "paused" } }),
    },
    {
      activity: "searching",
      state: "searches that just started",
      change: async () =>
        prisma.productQuery.create({
          data: {
            organization: { connect: { id: organization.organizationId } },
            product: { connect: { id: product.id } },
            campaign: { connect: { id: product.campaignId } },
            origin: "planned",
            query: {
              create: {
                fingerprint: randomUUID(),
                intervalMinutes: 60,
                kind: "asking",
                nextRunAt: new Date(Date.now() + time.ONE_DAY),
                source: "reddit",
                spec: { type: "phrase", phrase: "invoice reminders" },
              },
            },
          },
        }),
    },
  ])("says $activity for $state", async ({ activity, change }) => {
    await change();

    await expect(readList()).resolves.toMatchObject({ activity, leads: [], total: 0 });
  });

  it.each(["?page=0", "?page=two", "?status=lost"])("refuses %s", async (query) => {
    const response = await web(organization.owner, "GET", leadsPath(organization, query));

    expect(response.status).toBe(httpStatus.BAD_REQUEST);
  });
});

describe("one lead (integration)", () => {
  it.each([
    [
      "the readable address once it is known",
      "https://linkedin.com/in/michael-k-davies",
      "michael-k-davies",
    ],
    ["the address it was found by until then", null, null],
  ])("links a LinkedIn lead to %s", async (_case, linkedinUrl, username) => {
    const profileUrl = `https://linkedin.com/in/ACoAA${randomUUID()}`;
    const lead = await seedLead(product, {
      lead: { personKey: profileUrl },
      person: { linkedinUrl, profileUrl },
      signal: { authorProfileUrl: profileUrl, source: "linkedin" },
    });

    await expect(readLead(lead.id)).resolves.toMatchObject({
      profiles: { linkedin: { url: linkedinUrl ?? profileUrl, username }, reddit: null, x: null },
    });
  });

  it("tells why it was found, every signal, what is known about the company, and what to write", async () => {
    const orbit = await prisma.company.create({
      data: {
        country: "PT",
        description: "Invented\u200B tools",
        domain: `${randomUUID()}.example`,
        enrichedAt: new Date(),
        linkedinUrl: "https://linkedin.com/company/orbit",
        name: "Orbit Labs",
        size: "11-50",
        xUrl: "javascript:alert(1)",
      },
    });
    const lead = await seedLead(product, {
      lead: {
        channel: "direct",
        messages: { reply: written("In public"), direct: written("Hi Robin") },
        status: "ready",
      },
      person: { name: "Robin Orbit", company: "Orbit", companyId: orbit.id, location: "Lisbon" },
      signal: {
        postedAt: new Date("2026-12-01T10:00:00Z"),
        text: "Losing\u200B invoices",
        url: "https://reddit.com/r/saas/1",
      },
      grade: { kind: "complaining", whyNow: "Their tool lost data" },
    });
    const event = await prisma.signal.create({
      data: {
        externalId: randomUUID(),
        kind: "engaging",
        postedAt: new Date("2026-12-05T10:00:00Z"),
        source: "x",
        text: "Reacted (LIKE) to a post by Nova",
        url: "javascript:alert(1)",
      },
    });
    await prisma.signalGrade.create({
      data: {
        leadId: lead.id,
        organizationId: organization.organizationId,
        campaignId: product.id,
        productId: product.id,
        score: 60,
        signalId: event.id,
      },
    });

    await expect(readLead(lead.id)).resolves.toEqual({
      id: lead.id,
      campaign: { id: product.id, name: "Main campaign" },
      status: "ready",
      score: 80,
      foundAt: lead.createdAt.toISOString(),
      name: "Robin Orbit",
      photoUrl: null,
      role: lead.topSignal?.authorHeadline ?? null,
      company: "Orbit",
      companyLogoUrl: null,
      hasPerson: true,
      whyNow: "Their tool lost data",
      rejectionCode: null,
      rejectionReason: null,
      companyDetails: {
        name: "Orbit",
        logoUrl: null,
        description: "Invented tools",
        website: `https://${String(orbit.domain)}/`,
        linkedinUrl: "https://linkedin.com/company/orbit",
        xUrl: null,
        industry: null,
        size: "11-50",
        location: "PT",
      },
      companyLookup: null,
      contact: {
        canTypeCompany: false,
        edited: {
          company: null,
          email: null,
          linkedinUrl: null,
          location: null,
          name: null,
          position: null,
          xUrl: null,
        },
        email: null,
        emailAt: null,
        foundFrom: null,
        foundThrough: null,
        isCompanyOnly: false,
        site: null,
        suggestedProfileUrl: null,
      },
      contactSearch: "not_offered",
      draft: null,
      location: "Lisbon",
      profiles: {
        linkedin: null,
        reddit: {
          url: lead.person?.profileUrl,
          username: lead.person?.profileUrl.split("/").at(-1),
        },
        x: null,
      },
      messages: [
        {
          channel: "direct",
          sendTo: lead.person?.profileUrl,
          sent: false,
          subject: null,
          text: "Hi Robin",
        },
        {
          channel: "reply",
          sendTo: "https://reddit.com/r/saas/1",
          sent: false,
          subject: null,
          text: "In public",
        },
      ],
      sequence: null,
      signals: [
        {
          id: event.id,
          kind: "engaging",
          source: "x",
          postedAt: "2026-12-05T10:00:00.000Z",
          text: "Reacted to a post by Nova",
          url: null,
          whyNow: null,
        },
        {
          id: lead.topSignalId,
          kind: "complaining",
          source: "reddit",
          postedAt: "2026-12-01T10:00:00.000Z",
          text: "Losing invoices",
          url: "https://reddit.com/r/saas/1",
          whyNow: "Their tool lost data",
        },
      ],
      templateIssue: null,
    });
    await prisma.company.delete({ where: { id: orbit.id } });
  });

  it("offers no public reply and no address when a company has a job opening", async () => {
    const { id } = await seedLead(product, {
      lead: {
        channel: "direct",
        messages: { reply: written("In public"), direct: written("Hi there") },
        personKey: "https://linkedin.com/company/orbit",
        status: "ready",
      },
      signal: {
        authorHeadline: null,
        authorName: null,
        companyName: "Orbit",
        kind: "hiring",
        source: "linkedin",
      },
    });

    await expect(readLead(id)).resolves.toMatchObject({
      name: "Orbit",
      role: null,
      company: "Orbit",
      hasPerson: false,
      companyDetails: { name: "Orbit", website: null },
      profiles: { linkedin: null, reddit: null, x: null },
      messages: [{ channel: "direct", sendTo: null, text: "Hi there" }],
    });
  });

  it("shows the post behind a lead that has no grade, and an email to its address", async () => {
    const { id, topSignalId } = await seedLead(product, {
      lead: { channel: "email", messages: { email: written("Hi", "Invoices") }, status: "ready" },
      person: { email: "robin@orbit.example" },
      signal: { text: "" },
    });
    await prisma.signalGrade.deleteMany({ where: { leadId: id } });

    await expect(readLead(id)).resolves.toMatchObject({
      whyNow: null,
      messages: [{ channel: "email", sendTo: "robin@orbit.example", subject: "Invoices" }],
      signals: [{ id: topSignalId, source: "reddit", text: null, whyNow: null }],
    });
  });

  it("marks the message of one channel as sent once, whoever asks again", async () => {
    const { id } = await seedLead(product, {
      lead: {
        channel: "direct",
        messages: { reply: written("In public"), direct: written("Hi Robin") },
        status: "ready",
      },
    });

    const first = await markSent(id, "reply");
    const again = await markSent(id, "direct", organization.owner);

    for (const response of [first, again]) {
      expect(response.status).toBe(httpStatus.OK);
      expect(LeadResponseSchema.parse(await response.json()).data).toMatchObject({
        status: "contacted",
        messages: [
          { channel: "direct", sent: false },
          { channel: "reply", sent: true },
        ],
      });
    }

    await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
      status: "contacted",
      sentChannel: "reply",
      sentText: "In public",
    });
    await expect(prisma.leadEvent.findMany({ where: { leadId: id } })).resolves.toMatchObject([
      { type: "contacted" },
    ]);
  });

  it.each(["new", "hidden", "replied", "won", "rejected"] as const)(
    "changes nothing when a %s lead is marked as sent",
    async (status) => {
      const { id } = await seedLead(product, { lead: { status } });

      const response = await markSent(id, "direct");

      expect(response.status).toBe(httpStatus.OK);
      await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
        status,
        sentChannel: null,
      });
      await expect(prisma.leadEvent.count({ where: { leadId: id } })).resolves.toBe(0);
    },
  );

  it("shows a sent text that has no written message", async () => {
    const { id } = await seedLead(product, {
      lead: { sentChannel: "email", sentText: "My own words", status: "contacted" },
    });

    await expect(readLead(id)).resolves.toMatchObject({
      messages: [{ channel: "email", sendTo: null, sent: true, text: "My own words" }],
    });
  });

  it("stores the text that was shown, not the template as it is by then", async () => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });
    await useTemplate("How do you handle late payers?");
    const [message] = (await readLead(id)).messages;
    await useTemplate("Late payers? Try something new.");

    const lead = await answeredLead(
      await putSent(id, { channel: message?.channel, text: message?.text }),
    );

    expect(lead.messages).toContainEqual(
      expect.objectContaining({ sent: true, text: "How do you handle late payers?" }),
    );
    await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
      sentChannel: message?.channel,
      sentText: "How do you handle late payers?",
    });
  });

  it("keeps the subject of an email whose text is sent as it was written", async () => {
    const { id } = await seedLead(product, {
      lead: { messages: { email: written("Hi Robin", "Invoices") }, status: "ready" },
      person: { email: "robin@orbit.example" },
    });

    const lead = await answeredLead(await putSent(id, { channel: "email", text: " Hi Robin " }));

    expect(lead.messages).toMatchObject([{ sent: true, subject: "Invoices", text: "Hi Robin" }]);
  });

  it("marks a lead without a message as sent, without a channel, and takes it back", async () => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });
    await prisma.leadEvent.create({
      data: { leadId: id, organizationId: product.organizationId, type: "ready" },
    });
    await useTemplate("Hi {last_name}");
    await expect(readLead(id)).resolves.toMatchObject({ messages: [], status: "ready" });

    const sent = await answeredLead(await putSent(id, {}));

    expect(sent).toMatchObject({ messages: [], status: "contacted" });
    await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
      sentChannel: null,
      sentText: null,
    });
    await expect(answeredLead(await undo(id, "sent"))).resolves.toMatchObject({
      messages: [],
      status: "ready",
    });
  });

  it.each([
    ["empty", ""],
    ["invisible", " \u200B "],
    ["too long", "a".repeat(5001)],
  ])("refuses a sent text that is %s", async (_case, text) => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });

    expect((await putSent(id, { channel: "direct", text })).status).toBe(httpStatus.BAD_REQUEST);
  });

  it("refuses an unknown channel and a malformed id", async () => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });

    expect((await markSent(id, "phone")).status).toBe(httpStatus.BAD_REQUEST);
    expect((await markSent("lead-1", "direct")).status).toBe(httpStatus.BAD_REQUEST);
  });
});

describe("opening a lead (integration)", () => {
  const WRITTEN = [
    { channel: "reply", text: "In public" },
    { channel: "direct", text: "Hi Robin" },
  ] as const;

  async function seedUnwritten(lead: LeadSeed["lead"] = {}) {
    return seedLead(product, { lead: { status: "ready", ...lead } });
  }

  beforeEach(() => {
    installFetchRoutes();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has one draft written, whoever opens the lead and however often, and reading has none", async () => {
    const { id } = await seedUnwritten();
    const job = { type: "lead.draft", leadId: id };
    const calls = serveWriter(writes(WRITTEN));

    await expect(readLead(id)).resolves.toMatchObject({ draft: null, messages: [] });
    expect((await readList()).leads).toMatchObject([{ id, lacksMessage: false }]);
    expect(sentJobs).toEqual([]);

    const opened = await Promise.all(
      [organization.owner, organization.member, organization.member].map(async (user) =>
        openLead(id, {}, user),
      ),
    );
    expect(opened).toMatchObject(opened.map(() => ({ draft: "drafting", messages: [] })));
    expect(sentJobs).toEqual([job]);

    await deliverDraft(id);
    const drafted = await readLead(id);
    expect(drafted).toMatchObject({ draft: null, messages: [{ text: "In public" }, {}] });
    await expect(openLead(id)).resolves.toEqual(drafted);
    expect(sentJobs).toEqual([job]);
    expect(calls).toHaveLength(1);
  });

  it("still shows a stored company nothing proves, but none without a name", async () => {
    const [named, nameless] = await Promise.all(
      ["Orbit Labs", null].map(async (name) =>
        prisma.company.create({
          data: { domain: `${randomUUID()}.example`, enrichedAt: new Date(), name },
        }),
      ),
    );
    const shownWith = async (companyId: string | undefined, headline: string) => {
      const { id } = await seedLead(product, {
        lead: { status: "ready" },
        person: { companyId, foundCompanyId: null },
        signal: { authorHeadline: headline },
      });
      return readLead(id);
    };

    await expect(shownWith(named?.id, "Dad. Coffee.")).resolves.toMatchObject({
      companyDetails: { name: "Orbit Labs", website: `https://${String(named?.domain)}/` },
    });
    await expect(shownWith(nameless?.id, "VP Sales at Tern")).resolves.toMatchObject({
      companyDetails: { name: "Tern", website: null },
    });
    await prisma.company.deleteMany({
      where: { id: { in: [named, nameless].flatMap((company) => company?.id ?? []) } },
    });
  });

  it("has its company looked up next to the draft, and reading starts neither", async () => {
    const { id: companyId } = await prisma.company.create({
      data: { domain: `${randomUUID()}.example` },
    });
    const { id } = await seedLead(product, {
      lead: { status: "ready" },
      person: { company: "Orbit", companyId },
    });

    await expect(readLead(id)).resolves.toMatchObject({ companyLookup: null, draft: null });
    await readList();
    expect(sentJobs).toEqual([]);

    const searching = { companyLookup: "searching", draft: "drafting" };
    await expect(openLead(id)).resolves.toMatchObject(searching);
    await expect(readLead(id)).resolves.toMatchObject(searching);
    expect(sentJobs).toHaveLength(2);
    expect(sentJobs).toContainEqual({ type: "lead.draft", leadId: id });
    expect(sentJobs).toContainEqual({ type: "company.brand", companyId, leadId: id });
    await prisma.company.delete({ where: { id: companyId } });
  });

  it("says when the draft failed, and tries once more only when asked to", async () => {
    const { id } = await seedUnwritten();
    serveWriter(writes([]), writes([]));
    await openLead(id);
    await deliverDraft(id);

    await expect(openLead(id)).resolves.toMatchObject({ draft: "failed", messages: [] });
    expect(sentJobs).toHaveLength(1);

    await expect(openLead(id, { retry: true })).resolves.toMatchObject({ draft: "drafting" });
    expect(sentJobs).toHaveLength(2);
  });

  it("gives up on a draft that never came after three minutes", async () => {
    await prisma.messageTemplate.updateMany({
      data: { updatedAt: new Date(Date.now() - time.ONE_DAY) },
      where: { productId: product.id },
    });
    const waiting = await seedUnwritten({
      draftRequestedAt: new Date(Date.now() - 2.9 * time.ONE_MINUTE),
    });
    const lost = await seedUnwritten({
      draftRequestedAt: new Date(Date.now() - 3 * time.ONE_MINUTE),
    });

    await expect(readLead(waiting.id)).resolves.toMatchObject({ draft: "drafting" });
    await expect(readLead(lost.id)).resolves.toMatchObject({ draft: "failed" });
  });

  it("holds back a message in the old style while it is written again, and shows it when that fails", async () => {
    const messages = { direct: written("Current", null, 1), reply: written("Old style", null, 1) };
    const { id } = await seedUnwritten({ messages });
    await prisma.messageTemplate.updateMany({
      data: { version: 2 },
      where: { channel: "reply", productId: product.id },
    });

    await expect(openLead(id)).resolves.toMatchObject({
      draft: "drafting",
      messages: [{ channel: "direct", text: "Current" }],
    });
    expect(sentJobs).toHaveLength(1);

    await prisma.lead.update({ data: { draftFailedAt: new Date() }, where: { id } });
    const failed = await readLead(id);
    expect(failed.draft).toBe("failed");
    expect(failed.messages.map(({ text }) => text).toSorted()).toEqual(["Current", "Old style"]);
  });

  it("says when the month's limit is reached, and starts nothing", async () => {
    const { id } = await seedUnwritten();
    await repositories.providerUsage.create({
      costMicros: 14_900_000,
      operation: "lead.draft",
      productId: product.id,
      provider: "openrouter",
      units: 1,
    });

    for (const retry of [false, true]) {
      await expect(openLead(id, { retry })).resolves.toMatchObject({ draft: "limit_reached" });
    }
    expect(sentJobs).toEqual([]);
  });

  it("starts nothing for a lead that is still looked up or already decided", async () => {
    for (const status of ["new", "hidden", "contacted", "rejected"] as const) {
      const { id } = await seedUnwritten({ status });
      await expect(openLead(id)).resolves.toMatchObject({ draft: null, status });
    }

    expect(sentJobs).toEqual([]);
  });

  it("takes a rejection while the reply is being drafted", async () => {
    const { id } = await seedUnwritten();
    await openLead(id);

    const rejected = await answeredLead(await changeRejection(id, null));

    expect(rejected).toMatchObject({ draft: null, status: "rejected" });
  });
});

describe("rejecting a lead and taking it back (integration)", () => {
  it("rejects without a reason, then takes one, another one, and none again", async () => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });

    const answers = [];
    for (const reason of [null, "wrong_role", "wrong_location", null]) {
      answers.push(await answeredLead(await changeRejection(id, reason)));
    }

    expect(answers.map(({ rejectionCode, status }) => ({ rejectionCode, status }))).toEqual([
      { rejectionCode: null, status: "rejected" },
      { rejectionCode: "wrong_role", status: "rejected" },
      { rejectionCode: "wrong_location", status: "rejected" },
      { rejectionCode: null, status: "rejected" },
    ]);
    await expect(eventsOf(id)).resolves.toEqual(["rejected"]);
  });

  it("keeps the time of the rejection when only its reason changes", async () => {
    const statusChangedAt = new Date(Date.now() - time.ONE_DAY);
    const { id } = await seedLead(product, { lead: { status: "rejected", statusChangedAt } });

    await answeredLead(await changeRejection(id, "wrong_industry"));

    await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
      rejectionCode: "wrong_industry",
      statusChangedAt,
    });
  });

  it.each([
    { jobs: ["rejection.changed", "lead.enrich"], messages: {}, status: "new" },
    { jobs: ["rejection.changed"], messages: { direct: written("Hi Robin") }, status: "ready" },
  ] as const)(
    "brings a $status lead back as it was, and looks up only one that is not ready",
    async ({ jobs, messages, status }) => {
      const { id } = await seedLead(product, { lead: { messages, status } });
      await answeredLead(await changeRejection(id, "wrong_role"));
      sentJobs.length = 0;

      const lead = await answeredLead(await undo(id, "rejection"));

      expect(lead).toMatchObject({ rejectionCode: null, status });
      expect(sentJobs).toEqual(jobs.map((type) => ({ leadId: id, type })));
      await expect(eventsOf(id)).resolves.toEqual([]);
    },
  );

  it("brings a contacted lead back with what was sent", async () => {
    const { id } = await seedLead(product, {
      lead: { messages: { direct: written("Hi Robin") }, status: "ready" },
    });
    await markSent(id, "direct");
    await changeRejection(id, null);

    const lead = await answeredLead(await undo(id, "rejection"));

    expect(lead).toMatchObject({ messages: [{ sent: true }], status: "contacted" });
    await expect(eventsOf(id)).resolves.toEqual(["contacted"]);
  });

  it("takes back a message marked as sent, so the report doesn't count it", async () => {
    const { id } = await seedLead(product, {
      lead: { messages: { direct: written("Hi Robin") }, status: "ready" },
    });
    const contacted = async () => {
      const { totals } = await repositories.leadReport.countOutcomes({
        foundAfter: new Date(0),
        organizationId: organization.organizationId,
        searchLimit: 1,
      });
      return totals.contacted;
    };
    await markSent(id, "direct");
    await expect(contacted()).resolves.toBe(1);

    const lead = await answeredLead(await undo(id, "sent"));

    expect(lead).toMatchObject({ messages: [{ sent: false }], status: "ready" });
    await expect(contacted()).resolves.toBe(0);
    await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
      sentChannel: null,
      sentText: null,
    });
  });

  it.each([
    { status: "replied", what: "sent" },
    { status: "rejected", what: "sent" },
    { status: "ready", what: "rejection" },
    { status: "won", what: "rejection" },
  ] as const)(
    "changes nothing when $what is undone on a $status lead",
    async ({ status, what }) => {
      const { id } = await seedLead(product, { lead: { rejectionReason: "Too small", status } });
      const before = await prisma.lead.findUnique({ where: { id } });

      await expect(answeredLead(await undo(id, what))).resolves.toMatchObject({ status });

      await expect(prisma.lead.findUnique({ where: { id } })).resolves.toEqual(before);
    },
  );

  it.each(["too_expensive", 1, undefined])("refuses the reason %s", async (reason) => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });

    expect((await changeRejection(id, reason)).status).toBe(httpStatus.BAD_REQUEST);
    await expect(prisma.lead.findUnique({ where: { id } })).resolves.toMatchObject({
      status: "ready",
    });
  });
});

describe("rejecting a lead for another reason (integration)", () => {
  const reject = async (leadId: string, body: object) =>
    web(organization.member, "PUT", leadsPath(organization, `/${leadId}/rejection`), body);
  const other = (note: string) => ({ note, reason: "other" });

  it("replaces a code by a text and back, and Undo takes the text away", async () => {
    const { id } = await seedLead(product, {
      lead: { messages: { direct: written("Hi Robin") }, status: "ready" },
    });

    const answers = [];
    for (const body of [
      other("  Only\u200B sells to banks "),
      { reason: "wrong_role" },
      other("A student"),
      { reason: null },
    ]) {
      sentJobs.length = 0;
      answers.push(await answeredLead(await reject(id, body)));
    }

    expect(sentJobs).toContainEqual({ leadId: id, type: "rejection.changed" });
    expect(
      answers.map(({ rejectionCode, rejectionReason }) => [rejectionCode, rejectionReason]),
    ).toEqual([
      [null, "Only sells to banks"],
      ["wrong_role", null],
      [null, "A student"],
      [null, "A student"],
    ]);
    await expect(answeredLead(await undo(id, "rejection"))).resolves.toMatchObject({
      rejectionCode: null,
      rejectionReason: null,
      status: "ready",
    });
  });

  it.each([
    ["no text", { reason: "other" }],
    ["an empty text", other(" \u200B ")],
    ["more than 200 characters", other("n".repeat(201))],
  ])("refuses %s", async (_case, body) => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });

    expect((await reject(id, body)).status).toBe(httpStatus.BAD_REQUEST);
    await expect(readLead(id)).resolves.toMatchObject({ status: "ready" });
  });
});

describe("who may see leads (integration)", () => {
  it("refuses a lead of another organization by its id, and leaves it as it was", async () => {
    const missing = refused(httpStatus.NOT_FOUND, errors.NOT_FOUND);
    await seedTemplates(strangerProduct);

    for (const status of ["ready", "contacted", "rejected"] as const) {
      const theirs = await seedLead(strangerProduct, { lead: { status } });
      const before = await prisma.lead.findUnique({ where: { id: theirs.id } });

      for (const owner of [organization, stranger]) {
        for (const { body, method, rest } of LEAD_CALLS) {
          const path = leadsPath(owner, `/${theirs.id}${rest}`);
          await expect(refusal(await web(organization.owner, method, path, body))).resolves.toEqual(
            missing,
          );
        }
      }

      await expect(prisma.lead.findUnique({ where: { id: theirs.id } })).resolves.toEqual(before);
    }

    expect(sentJobs).toEqual([]);
  });

  it("opens no lead and records nothing without a subscription, for the owner too", async () => {
    const { id } = await seedLead(product, { lead: { status: "ready" } });
    await endPlan(organization);

    for (const user of [organization.owner, organization.member]) {
      for (const { body, method, rest } of LEAD_CALLS) {
        const response = await web(user, method, leadsPath(organization, `/${id}${rest}`), body);

        await expect(refusal(response)).resolves.toEqual(
          refused(httpStatus.PAYMENT_REQUIRED, errors.ORGANIZATION_ACCESS_RESTRICTED),
        );
      }
    }

    await expect(prisma.leadEvent.count({ where: { leadId: id } })).resolves.toBe(0);
    expect(sentJobs).toEqual([]);
  });

  it("keeps another organization's leads out of the list and the number", async () => {
    await seedLeads(product, 1, "ready");
    const theirs = await seedLead(strangerProduct, { lead: { status: "ready" } });

    const { counts, leads } = await readList();
    const count = await web(organization.owner, "GET", leadsPath(organization, "/count"));

    expect(leads.map(({ id }) => id)).not.toContain(theirs.id);
    expect(counts.ready).toBe(1);
    expect(LeadCountResponseSchema.parse(await count.json()).data).toEqual({ count: 1 });
  });

  it.each(["", "?status=ready", "/count"])(
    "answers a person of another organization like one that does not exist: %s",
    async (rest) => {
      await seedLeads(product, 1, "ready");

      const response = await web(stranger.owner, "GET", leadsPath(organization, rest));

      await expect(refusal(response)).resolves.toEqual(
        refused(httpStatus.NOT_FOUND, errors.NOT_FOUND),
      );
    },
  );

  it.each<LeadCall>([
    { method: "GET", rest: "" },
    { method: "GET", rest: "/count" },
    ...LEAD_CALLS.map((call) => ({ ...call, rest: `/${randomUUID()}${call.rest}` })),
  ])("asks a signed-out caller to sign in: $method $rest", async ({ body, method, rest }) => {
    mockGetSession.mockResolvedValue(null);

    const response = await app.request(`/api${leadsPath(organization, rest)}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });

    expect(response.status).toBe(httpStatus.UNAUTHORIZED);
  });

  it("gives the owner of an unpaid organization the number of leads waiting, and no lead", async () => {
    await seedLeads(product, 1, "new");
    await seedLeads(product, 2, "ready");
    await seedLeads(product, 1, "contacted");
    await seedLeads(product, 2, "rejected");
    await seedLeads(product, 2, "hidden");
    await endPlan(organization);

    const list = await web(organization.owner, "GET", leadsPath(organization));
    const count = await web(organization.owner, "GET", leadsPath(organization, "/count"));

    await expect(refusal(list)).resolves.toEqual(
      refused(httpStatus.PAYMENT_REQUIRED, errors.ORGANIZATION_ACCESS_RESTRICTED),
    );
    expect(LeadCountResponseSchema.parse(await count.json()).data).toEqual({ count: 3 });
  });

  it("gives other members of an unpaid organization nothing", async () => {
    await endPlan(organization);

    for (const rest of ["", "/count"]) {
      const response = await web(organization.admin, "GET", leadsPath(organization, rest));
      expect(response.status).toBe(httpStatus.PAYMENT_REQUIRED);
    }
  });
});
