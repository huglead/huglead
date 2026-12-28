import type { Person } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadResponseSchema } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineConstants } from "../../src/engine/constants.js";
import { failNextSend, jobDelays, sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead, storedLead, written } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import {
  ageContactSearches,
  answerContact,
  answerEmail,
  answerNobody,
  emailAnswer,
  PHOTO,
  ROBIN_ANSWER,
  seedReadyProduct,
} from "../helpers/lead-contacts.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import {
  EMAIL_FINDER_URL,
  LINKEDIN_URL,
  linkedInAnswer,
  linkedInProfileCall,
  MEMBER_URL,
  PEOPLE_ENRICH_URL,
  PEOPLE_SEARCH_URL,
  REDDIT_URL,
  X_URL,
} from "../helpers/person-lookups.js";
import { answerImage, clearPages } from "../helpers/pinned-pages.js";
import { sessionClient } from "../helpers/session-client.js";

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

vi.mock("../../src/lib/claims.js", { spy: true });

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const { app } = await import("../../src/app.js");
const claims = await import("../../src/lib/claims.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { profileHash, removePerson } = await import("../../src/engine/person.js");

const web = sessionClient(app, mockGetSession);
const NINETY_DAYS = 3 * time.THIRTY_DAYS;
const { contact, employee, requestLifetimeMs, startsPerDay } = engineConstants.contactSearch;
const FROM_LINKEDIN: LeadSeed = {
  lead: { personKey: LINKEDIN_URL, status: "ready" },
  person: { name: "Robin Orbit", profileUrl: LINKEDIN_URL },
  signal: { authorName: "Robin Orbit", authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
};
const FORUM_URL = "https://forum.example/members/late_payer_7";
const FROM_FORUM: LeadSeed = {
  lead: { personKey: FORUM_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: FORUM_URL },
  signal: { authorHandle: "late_payer_7", authorProfileUrl: FORUM_URL, source: "web" },
};
const FROM_REDDIT: LeadSeed = {
  lead: { personKey: REDDIT_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: REDDIT_URL },
  signal: { authorHandle: "late_payer_7", authorProfileUrl: REDDIT_URL, source: "reddit" },
};
const FROM_X: LeadSeed = {
  lead: { personKey: X_URL, status: "ready" },
  person: { name: "robin", profileUrl: X_URL },
  signal: { authorHandle: "robin_orbit", authorProfileUrl: X_URL, source: "x" },
};
const NAMED_ON_X: LeadSeed = {
  ...FROM_X,
  person: { name: "Robin Orbit", profileUrl: X_URL },
  signal: { ...FROM_X.signal, authorName: "Robin Orbit" },
};
const NAME_AND_COMPANY = { company: "orbit.example", name: "Robin Orbit" };
const TYPED_ON_X = { name: "Robin Orbit", xUrl: X_URL };
const FROM_COMPANY: LeadSeed = {
  lead: { personKey: "company:orbit.example", status: "ready" },
  signal: {
    authorProfileUrl: null,
    companyDomain: "orbit.example",
    companyName: "Orbit",
    kind: "hiring",
    source: "linkedin",
  },
};
const KIM_URL = "https://linkedin.com/in/kim-comet";
const KIM = { email: "kim@nova.example", first_name: "Kim", last_name: "Comet" };
const EMPLOYEE = {
  name: "Robin Orbit",
  profiles: [LINKEDIN_URL],
  location: { city: "Lisbon", region: null, country_code: "PT" },
  role: { title: "Operations lead", company: { name: "Orbit" } },
  is_founder: false,
};

interface Owned {
  id: string;
  organizationId: string;
}

let organization: OrganizationRoster;
let stranger: OrganizationRoster;
let product: Subscriber;
let strangerProduct: Subscriber;

async function call(method: string, { id, organizationId }: Owned, rest: string, body?: object) {
  const { member } = organizationId === stranger.organizationId ? stranger : organization;
  return web(member, method, `/organizations/${organizationId}/leads/${id}${rest}`, body);
}

async function detailsIn(response: Response) {
  expect(response.status).toBe(httpStatus.OK);
  return LeadResponseSchema.parse(await response.json()).data;
}

async function read(lead: Owned) {
  return detailsIn(await call("GET", lead, ""));
}

async function click(lead: Owned, body: object = {}) {
  return detailsIn(await call("POST", lead, "/contact-lookup", body));
}

async function takeOff(lead: Owned) {
  return detailsIn(await call("DELETE", lead, "/contact-lookup"));
}

async function edit(lead: Owned, body: object) {
  return detailsIn(await call("PATCH", lead, "/contact", body));
}

async function expectRefused(response: Response, message: string): Promise<void> {
  expect(response.status).toBe(httpStatus.BAD_REQUEST);
  expect(ErrorResponseSchema.parse(await response.json()).message).toBe(message);
}

async function seedCompanyLead() {
  return seedLead(product, FROM_COMPANY);
}

function foundRobin(person: object = {}): Response {
  return Response.json(
    { match: { status: "candidate", score: 95, person: { ...ROBIN_ANSWER, ...person } } },
    { headers: { "X-Credits-Used": "20" } },
  );
}

function answerEmployees(...employees: object[]): Request[] {
  return answerFetch(PEOPLE_SEARCH_URL, () =>
    Response.json({ results: employees }, { headers: { "X-Credits-Used": "10" } }),
  );
}

async function runJobs(): Promise<unknown[]> {
  return deliverJobs(sentJobs.splice(0));
}

async function search(lead: Owned, body?: object) {
  await click(lead, body);
  await runJobs();

  return read(lead);
}

async function costs(operation: string = contact.operation) {
  return prisma.providerUsage.findMany({
    where: { operation },
    select: { costMicros: true, leadId: true, units: true },
  });
}

async function personAt(profileUrl: string): Promise<Person | null> {
  return prisma.person.findUnique({ where: { profileUrl } });
}

beforeEach(async () => {
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  env.TREG_TOKEN = "treg-test-token";
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  installFetchRoutes();
  clearPages();
  answerImage(PHOTO);
  await resetEngine();
  await prisma.company.deleteMany();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedReadyProduct(organization);
  strangerProduct = await seedReadyProduct(stranger);
});

afterEach(() => {
  env.TREG_TOKEN = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

describe("finding the contact details of a known person (integration)", () => {
  it("searches once with everything that is known, for every organization, and stores no phone number", async () => {
    const requests = answerContact();
    const company = await prisma.company.create({
      data: { domain: "orbit.example", name: "Orbit" },
    });
    const lead = await seedLead(product, {
      ...NAMED_ON_X,
      person: { ...NAMED_ON_X.person, company: "Orbit", companyId: company.id },
    });
    const elsewhere = await seedLead(strangerProduct, {
      ...NAMED_ON_X,
      person: undefined,
    });
    await prisma.lead.update({
      where: { id: elsewhere.id },
      data: { personId: lead.personId },
    });

    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
    expect(requests).toEqual([]);
    await expect(click(lead)).resolves.toMatchObject({ contactSearch: "searching" });
    expect(sentJobs).toEqual([{ type: "lead.contact", leadId: lead.id }]);
    await expect(runJobs()).resolves.toEqual(["acknowledged"]);

    for (const known of [lead, elsewhere]) {
      await expect(read(known)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example", foundFrom: null },
        contactSearch: null,
        photoUrl: expect.stringContaining(`${env.CDN_URL}/people/`),
        profiles: { linkedin: { url: LINKEDIN_URL }, x: { url: X_URL } },
        role: "Operations Director",
      });
      await click(known);
    }

    expect(sentJobs).toEqual([]);
    expect(requests).toHaveLength(1);
    await expect(requests[0]?.json()).resolves.toEqual({
      company: { domain: "orbit.example", name: "Orbit" },
      name: { first: "Robin", last: "Orbit" },
      social_urls: [X_URL],
    });
    await expect(costs()).resolves.toEqual([{ costMicros: 40_000, leadId: lead.id, units: 20 }]);
    const stored = JSON.stringify([await prisma.person.findMany(), await prisma.lead.findMany()]);
    expect(stored).not.toMatch(/\+351|555 0100/);
  });

  it("starts one search for a double click and one call for a job delivered twice", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);

    await Promise.all([click(lead), click(lead)]);
    expect(sentJobs).toHaveLength(1);
    const [job] = sentJobs.splice(0);
    await deliverJobs(job === undefined ? [] : [job, job]);
    await runJobs();

    expect(requests).toHaveLength(1);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: null });
  });

  it("buys no second answer by itself when the first one was not saved, then offers a new search", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    await click(lead);
    const jobs = sentJobs.splice(0);

    vi.spyOn(repositories.person, "update").mockRejectedValueOnce(new Error("D1 is down"));
    await deliverJobs(jobs);
    await expect(deliverJobs(jobs)).resolves.toEqual(["acknowledged"]);

    expect(requests).toHaveLength(1);
    await prisma.person.updateMany({
      data: {
        contactCheckedAt: new Date(Date.now() - engineConstants.contactSearch.requestLifetimeMs),
      },
    });
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: "robin@orbit.example" },
    });
    expect(requests).toHaveLength(2);
  });

  it("shows the answer that another lead of the same person waits for, without a second call", async () => {
    const lead = await seedLead(product, NAMED_ON_X);
    const other = await seedLead(strangerProduct, { ...NAMED_ON_X, person: undefined });
    await prisma.lead.update({ where: { id: other.id }, data: { personId: lead.personId } });
    let calls = 0;
    routeFetch(PEOPLE_ENRICH_URL, async () => {
      calls += 1;
      await expect(click(other)).resolves.toMatchObject({ contactSearch: "searching" });
      return foundRobin();
    });

    await click(lead);
    await runJobs();

    expect(sentJobs).toEqual([]);
    expect(calls).toBe(1);
    await expect(read(other)).resolves.toMatchObject({ contact: { email: "robin@orbit.example" } });
  });

  it("waits its turn while two leads get the same added profile, then takes the first answer", async () => {
    const [lead, other] = [
      await seedLead(product, FROM_FORUM),
      await seedLead(strangerProduct, { ...FROM_FORUM, person: undefined }),
    ];
    let calls = 0;
    routeFetch(PEOPLE_ENRICH_URL, async () => {
      calls += 1;
      await click(other, TYPED_ON_X);
      await runJobs();
      return foundRobin();
    });

    await search(lead, TYPED_ON_X);

    const [waiting] = sentJobs;
    expect(waiting).toEqual({ type: "lead.contact", leadId: other.id });
    expect(waiting && jobDelays.get(waiting)).toBe(10);
    await runJobs();
    expect(calls).toBe(1);
    await expect(read(other)).resolves.toMatchObject({ contact: { email: "robin@orbit.example" } });
  });

  it("says that a person was found without an email for 90 days, and pays for no second search", async () => {
    const requests = answerContact({ email: null, social_urls: [X_URL] });
    const lead = await seedLead(product, NAMED_ON_X);

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "no_email" });
    await search(lead);
    expect(requests).toHaveLength(1);

    await prisma.person.updateMany({
      data: { contactCheckedAt: new Date(Date.now() - NINETY_DAYS) },
    });
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
  });

  it("offers a new search after a miss only once something new is known", async () => {
    const requests = answerNobody();
    const lead = await seedLead(product, NAMED_ON_X);

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "not_found" });
    await search(lead);
    expect(requests).toHaveLength(1);

    const company = await prisma.company.create({
      data: { domain: "orbit.example", name: "Orbit" },
    });
    await prisma.person.updateMany({ data: { company: "Orbit", companyId: company.id } });

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "not_found" });
    expect(requests).toHaveLength(2);
  });

  it("keeps what is known and adds only what is missing", async () => {
    answerContact({ location: { display: "Porto, Portugal" }, name: { full: "Robin O. Orbit" } });
    const known = { company: "Nova", location: "Lisbon, Portugal", role: "Founder" };
    const lead = await seedLead(product, {
      ...NAMED_ON_X,
      person: { ...NAMED_ON_X.person, ...known },
    });

    await search(lead);

    await expect(personAt(X_URL)).resolves.toMatchObject({
      ...known,
      companyId: null,
      email: "robin@orbit.example",
      linkedinUrl: LINKEDIN_URL,
      name: "Robin Orbit",
    });
  });

  it.each([
    { from: "LinkedIn", profileUrl: LINKEDIN_URL, seed: FROM_LINKEDIN },
    { from: "X", profileUrl: X_URL, seed: NAMED_ON_X },
  ])(
    "links a lead from $from to someone Huglead knows already, without a search",
    async ({ profileUrl, seed: { lead: ready, signal } }) => {
      const requests = [answerContact(), answerEmail()];
      const known = await prisma.person.create({
        data: { email: "robin@orbit.example", name: "Robin Orbit", profileUrl },
      });
      const lead = await seedLead(product, { lead: ready, signal });

      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example" },
        contactSearch: null,
      });
      expect((await storedLead(lead.id)).personId).toBe(known.id);
      expect(requests.flat()).toEqual([]);
    },
  );

  it("stores the person first when nobody was stored for the lead yet", async () => {
    const requests = answerContact();
    const { lead: ready, signal } = NAMED_ON_X;
    const lead = await seedLead(product, { lead: ready, signal });

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: null },
      role: "Operations Director",
    });
    expect(requests).toHaveLength(1);
    await expect(personAt(X_URL)).resolves.toMatchObject({ contactMatched: true });
  });

  it("adds a name nobody knew, and keeps the known company without one in the answer", async () => {
    answerContact({ current_role: null });
    const lead = await seedLead(product, {
      ...NAMED_ON_X,
      person: { company: "Nova", profileUrl: X_URL },
    });

    await search(lead);

    await expect(personAt(X_URL)).resolves.toMatchObject({
      company: "Nova",
      name: "Robin Orbit",
      role: null,
    });
  });

  it("finds an author without a profile by name and company, and says so", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, {
      lead: { personKey: "page:orbit-story", status: "ready" },
      signal: {
        authorName: "Robin Orbit",
        authorProfileUrl: null,
        companyDomain: "orbit.example",
        companyName: "Orbit",
        source: "web",
      },
    });

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: "name_and_company" },
      role: "Operations Director",
    });
    expect(requests).toHaveLength(1);
  });

  it("asks nobody when the person changes right before the search", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    const reserve = repositories.providerUsage.reserveOrganizationCost.bind(
      repositories.providerUsage,
    );
    vi.spyOn(repositories.providerUsage, "reserveOrganizationCost").mockImplementationOnce(
      async (reservation) => {
        await prisma.person.updateMany({ data: { contactCheckedAt: new Date() } });
        return reserve(reservation);
      },
    );

    await search(lead);

    expect(requests).toEqual([]);
    await expect(costs()).resolves.toMatchObject([{ costMicros: 0 }]);
  });

  it.each([
    { body: {}, failure: "a refusal", seed: NAMED_ON_X, status: httpStatus.TOO_MANY_REQUESTS },
    {
      body: NAME_AND_COMPANY,
      failure: "an empty balance",
      seed: FROM_FORUM,
      status: httpStatus.PAYMENT_REQUIRED,
    },
  ])("offers another try after $failure, which cost nothing", async ({ body, seed, status }) => {
    answerFetch(
      PEOPLE_ENRICH_URL,
      () => new Response(null, { status, headers: { "X-Credits-Used": "0" } }),
    );
    const lead = await seedLead(product, seed);

    await expect(search(lead, body)).resolves.toMatchObject({ contactSearch: "failed" });

    const requests = answerContact();
    await expect(search(lead)).resolves.toMatchObject({ contactSearch: null });
    expect(requests).toHaveLength(1);
  });

  it.each([
    { body: {}, seed: NAMED_ON_X, whose: "a known person" },
    { body: NAME_AND_COMPANY, seed: FROM_FORUM, whose: "an added name" },
  ])(
    "repeats a search for $whose that may have been charged only when it is asked to",
    async ({ body, seed }) => {
      let calls = 0;
      routeFetch(PEOPLE_ENRICH_URL, async () => {
        calls += 1;
        throw new Error("socket hang up");
      });
      const lead = await seedLead(product, seed);

      await click(lead, body);
      const jobs = sentJobs.splice(0);
      await deliverJobs([...jobs, ...jobs]);
      await runJobs();

      expect(calls).toBe(1);
      expect(sentJobs).toEqual([]);
      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "failed" });
      expect(JSON.stringify(mockReportError.mock.calls)).not.toContain("robin");

      const requests = answerContact();
      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example" },
      });
      expect(requests).toHaveLength(1);
      const paid = (await costs()).map(({ costMicros }) => costMicros);
      expect(paid.toSorted()).toEqual([40_000, contact.maxCostMicros]);
    },
  );

  it("never buys an answer again that was charged and can't be read", async () => {
    const requests = answerFetch(PEOPLE_ENRICH_URL, () =>
      Response.json({ match: { status: "candidate" } }, { headers: { "X-Credits-Used": "20" } }),
    );
    const lead = await seedLead(product, NAMED_ON_X);

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "not_found" });
    await search(lead);

    expect(requests).toHaveLength(1);
    await expect(costs()).resolves.toMatchObject([{ costMicros: 40_000 }]);
  });

  it("says that it could not search without a key or a queue, and can be asked again", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    env.CONTEXT_DEV_API_KEY = undefined;
    await expect(click(lead)).resolves.toMatchObject({ contactSearch: "failed" });

    env.CONTEXT_DEV_API_KEY = "context-test-key";
    await click(lead);
    env.CONTEXT_DEV_API_KEY = undefined;
    await runJobs();
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "failed" });

    env.CONTEXT_DEV_API_KEY = "context-test-key";
    failNextSend(new Error("queue unavailable"));
    await expect(click(lead)).resolves.toMatchObject({ contactSearch: "failed" });
    expect(sentJobs).toEqual([]);
    expect(requests).toEqual([]);

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: null });
  });

  it("starts at most five searches a day for one lead", async () => {
    const requests = answerFetch(
      PEOPLE_ENRICH_URL,
      () =>
        new Response(null, {
          status: httpStatus.TOO_MANY_REQUESTS,
          headers: { "X-Credits-Used": "0" },
        }),
    );
    const lead = await seedLead(product, NAMED_ON_X);

    for (let clicks = 0; clicks <= startsPerDay; clicks += 1) {
      await expect(search(lead)).resolves.toMatchObject({ contactSearch: "failed" });
    }

    expect(requests).toHaveLength(startsPerDay);
  });

  it("stops at the monthly limit of the organization", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    const spent = {
      costMicros: contact.monthlyMaxMicros - contact.maxCostMicros + 1,
      operation: contact.operation,
      productId: product.id,
      provider: "context_dev" as const,
      units: 1,
    };
    await prisma.providerUsage.create({ data: spent });

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "limit_reached" });
    expect(requests).toEqual([]);

    await prisma.providerUsage.deleteMany();
    await click(lead);
    await prisma.providerUsage.create({ data: spent });
    await runJobs();
    expect(requests).toEqual([]);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "limit_reached" });
  });

  it("can be started again when a search never came back", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    await click(lead);
    sentJobs.length = 0;
    await prisma.lead.update({
      where: { id: lead.id },
      data: { contactRequestedAt: new Date(Date.now() - requestLifetimeMs) },
    });

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: null });
    expect(requests).toHaveLength(1);
  });

  it("gives up when another search of the same person never ends", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    await click(lead);
    vi.mocked(claims.claimOnce).mockImplementationOnce(async () => {
      await prisma.lead.updateMany({ data: { contactRequestedAt: new Date(0) } });
      return false;
    });
    await prisma.lead.updateMany({ data: { contactRequestedAt: new Date(0) } });

    await runJobs();

    expect(sentJobs).toEqual([]);
    expect(requests).toEqual([]);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "failed" });
  });

  it.each([
    {
      change: "put aside",
      run: async () => prisma.lead.updateMany({ data: { status: "rejected" } }),
    },
    { change: "deleted", run: async () => prisma.lead.deleteMany() },
  ])("asks nobody when the lead is $change right before the search", async ({ run }) => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    await click(lead);
    vi.mocked(claims.claimOnce).mockImplementationOnce(async () => {
      await run();
      return true;
    });

    await runJobs();

    expect(requests).toEqual([]);
    await expect(prisma.lead.count({ where: { contactRequestedAt: { not: null } } })).resolves.toBe(
      0,
    );
  });

  it("asks nobody about a lead that was put aside meanwhile", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, NAMED_ON_X);
    await click(lead);
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "rejected" } });
    await runJobs();

    expect(requests).toEqual([]);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: null });
  });
});

describe("a lead from Reddit (integration)", () => {
  async function seedFoundEarlier(email: string | null) {
    const { id: contactPersonId } = await prisma.person.create({
      data: { email, name: "Robin Orbit", profileUrl: LINKEDIN_URL },
    });

    return seedLead(product, {
      ...FROM_REDDIT,
      lead: { ...FROM_REDDIT.lead, contactPersonId, editedLinkedinUrl: LINKEDIN_URL },
    });
  }

  it.each([{ linkedinUrl: LINKEDIN_URL }, { company: "Orbit", name: "Robin Orbit" }])(
    "is never searched, also once %j is typed, which its organization alone sees",
    async (typed) => {
      const lead = await seedLead(product, FROM_REDDIT);
      const elsewhere = await seedLead(strangerProduct, { ...FROM_REDDIT, person: undefined });
      await prisma.lead.update({ where: { id: elsewhere.id }, data: { personId: lead.personId } });
      const before = await read(elsewhere);
      expect(before).toMatchObject({ contact: { email: null }, contactSearch: "not_offered" });

      await expect(edit(lead, typed)).resolves.toMatchObject({
        contact: { edited: typed, foundFrom: null },
        contactSearch: "not_offered",
      });
      await expect(read(elsewhere)).resolves.toEqual(before);
      expect(sentJobs).toEqual([]);
    },
  );

  it.each([{}, { linkedinUrl: LINKEDIN_URL }, { company: "Orbit", name: "Robin Orbit" }])(
    "refuses a search with %j, and saves, queues and asks nothing",
    async (body) => {
      const requests = answerContact();
      const lead = await seedLead(product, FROM_REDDIT);

      await expectRefused(
        await call("POST", lead, "/contact-lookup", body),
        errors.CONTACT_DETAILS_NEEDED,
      );

      await expect(storedLead(lead.id)).resolves.toEqual(lead);
      expect([requests, sentJobs]).toEqual([[], []]);
    },
  );

  it("keeps showing a person who was found before, until they are taken off", async () => {
    const lead = await seedFoundEarlier("robin@orbit.example");
    await expect(read(lead)).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
      contactSearch: null,
      name: "Robin Orbit",
    });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: null }, email: null, foundFrom: null },
      contactSearch: "not_offered",
      name: "late_payer_7",
    });
  });

  it("offers no search for a person who was found before without an email", async () => {
    await expect(read(await seedFoundEarlier(null))).resolves.toMatchObject({
      contact: { email: null, foundFrom: "added_details" },
      contactSearch: "not_offered",
    });
  });

  it("ends a search that was queued before without a request, and never says that it searches", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, {
      ...FROM_REDDIT,
      lead: {
        ...FROM_REDDIT.lead,
        contactRequestedAt: new Date(),
        editedLinkedinUrl: LINKEDIN_URL,
      },
    });
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "not_offered" });

    await deliverJobs([{ type: "lead.contact", leadId: lead.id }]);

    expect([requests, sentJobs]).toEqual([[], []]);
    await expect(costs()).resolves.toEqual([]);
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      contactFailedAt: null,
      contactRequestedAt: null,
      editedLinkedinUrl: LINKEDIN_URL,
    });
  });

  it("suggests the profile from the person's own bio", async () => {
    const headline = "Studio owner. More on linkedin.com/in/robin-orbit";
    const lead = await seedLead(product, {
      ...FROM_REDDIT,
      person: { ...FROM_REDDIT.person, headline },
    });

    await expect(read(lead)).resolves.toMatchObject({
      contact: { suggestedProfileUrl: LINKEDIN_URL },
      contactSearch: "not_offered",
    });
  });
});

describe("finding who is behind an unknown author (integration)", () => {
  it.each([{}, { name: "Robin" }, { company: "Orbit" }, { email: "r@orbit.example" }])(
    "refuses a search with only %j, and saves nothing",
    async (body) => {
      const requests = answerContact();
      const lead = await seedLead(product, FROM_FORUM);
      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "needs_details" });

      await expectRefused(
        await call("POST", lead, "/contact-lookup", body),
        errors.CONTACT_DETAILS_NEEDED,
      );

      expect(requests).toEqual([]);
      expect(sentJobs).toEqual([]);
      const { edited } = (await read(lead)).contact;
      expect(Object.values(edited).every((typed) => typed === null)).toBe(true);
    },
  );

  it("shows the person of an added name and company to that organization alone, until they are taken off", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, FROM_FORUM);
    const elsewhere = await seedLead(strangerProduct, { ...FROM_FORUM, person: undefined });
    await prisma.lead.update({ where: { id: elsewhere.id }, data: { personId: lead.personId } });
    const [before, account] = await Promise.all([read(elsewhere), personAt(FORUM_URL)]);

    await expect(search(lead, NAME_AND_COMPANY)).resolves.toMatchObject({
      name: "Robin Orbit",
      company: "Orbit",
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
      contactSearch: null,
      location: "Lisbon, Portugal",
      photoUrl: expect.stringContaining(`${env.CDN_URL}/people/`),
      profiles: {
        linkedin: { url: LINKEDIN_URL },
        x: { url: X_URL },
      },
      role: "Operations Director",
    });
    expect(requests).toHaveLength(1);
    await expect(requests[0]?.json()).resolves.toEqual({
      company: { domain: "orbit.example" },
      name: { first: "Robin", last: "Orbit" },
    });
    await expect(read(elsewhere)).resolves.toEqual(before);
    await expect(personAt(FORUM_URL)).resolves.toEqual(account);

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { edited: NAME_AND_COMPANY, email: null, foundFrom: null },
      contactSearch: "wrong_person",
      photoUrl: null,
      profiles: { linkedin: null, x: null },
    });
  });

  it("never puts someone back whom the reader took off, until their own profile is added", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, FROM_FORUM);
    const details = { company: "orbit.example", name: "Robin Orbit" };
    await search(lead, { ...details, xUrl: X_URL });

    const taken = {
      contact: { edited: { ...details, xUrl: null }, email: null, foundFrom: null },
      contactSearch: "wrong_person",
      profiles: { linkedin: null, x: null },
    };
    await expect(takeOff(lead)).resolves.toMatchObject(taken);
    await expect(search(lead)).resolves.toMatchObject(taken);
    expect(requests).toHaveLength(1);

    await expect(search(lead, { company: "Orbit Studio" })).resolves.toMatchObject({
      contact: { foundFrom: null },
      contactSearch: "wrong_person",
    });
    expect(requests).toHaveLength(2);

    await expect(search(lead, { linkedinUrl: LINKEDIN_URL })).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
    });
    expect(requests).toHaveLength(2);
    expect((await storedLead(lead.id)).contactRejected).toEqual([]);
  });

  it("brings the person back for free when their details are typed again after another name", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, FROM_FORUM);
    const found = {
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
      name: "Robin Orbit",
    };
    await search(lead, { company: "orbit.example", name: "Robin Orbit" });
    await expect(edit(lead, { name: "Kim Comet" })).resolves.toMatchObject({
      contact: { email: null, foundFrom: null },
      contactSearch: "available",
      name: "Kim Comet",
    });

    await expect(search(lead, { name: "Robin Orbit" })).resolves.toMatchObject(found);
    expect(requests).toHaveLength(1);
  });

  it("does not buy the same answer again when the details that gave a wrong person return", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, FROM_FORUM);
    const details = { company: "orbit.example", name: "Robin Orbit" };
    await search(lead, details);
    await edit(lead, { name: null });
    await takeOff(lead);

    await expect(edit(lead, details)).resolves.toMatchObject({
      contact: { foundFrom: null },
      contactSearch: "wrong_person",
    });
    await search(lead);
    expect(requests).toHaveLength(1);
  });

  it("pays for nobody whom Huglead knows and the reader took off", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, FROM_X);
    await search(lead, { company: "orbit.example", name: "Robin Orbit" });
    await expect(takeOff(lead)).resolves.toMatchObject({
      contactSearch: "wrong_person",
      profiles: { x: { url: X_URL } },
    });

    await expect(search(lead, { company: "Orbit" })).resolves.toMatchObject({
      contact: { foundFrom: null },
      contactSearch: "wrong_person",
    });
    expect(requests).toHaveLength(1);
  });

  it("keeps somebody off of whose job nothing is known", async () => {
    const requests = answerContact({ current_role: null, social_urls: [X_URL] });
    const lead = await seedLead(product, FROM_FORUM);
    await expect(search(lead, NAME_AND_COMPANY)).resolves.toMatchObject({
      contact: { foundFrom: "added_details" },
    });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { edited: NAME_AND_COMPANY, foundFrom: null },
      contactSearch: "wrong_person",
    });
    await search(lead);
    expect(requests).toHaveLength(1);
  });

  it("does not suggest the profile from a bio again once its person was taken off", async () => {
    answerEmail();
    const headline = "Mostly linkedin.com/in/robin-orbit, sometimes x.com/rob";
    const lead = await seedLead(product, {
      ...FROM_FORUM,
      person: { ...FROM_FORUM.person, headline },
    });
    await expect(read(lead)).resolves.toMatchObject({
      contact: { suggestedProfileUrl: LINKEDIN_URL },
    });
    await search(lead, { linkedinUrl: LINKEDIN_URL });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { suggestedProfileUrl: "https://x.com/rob" },
    });
  });

  it("still offers the search by the lead's own profile after another person was taken off", async () => {
    answerEmail(KIM);
    const lead = await seedLead(product, FROM_LINKEDIN);
    await search(lead, { linkedinUrl: KIM_URL });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contactSearch: "available",
      name: "Robin Orbit",
      profiles: { linkedin: { url: LINKEDIN_URL } },
    });
  });

  it.each([
    { from: "X", seed: FROM_X, url: X_URL },
    { from: "a forum", seed: FROM_FORUM, url: FORUM_URL },
  ])(
    "keeps the person found for a lead from $from off the shared one, also once nothing typed is left",
    async ({ seed, url }) => {
      answerContact({ email: null, social_urls: [LINKEDIN_URL] });
      const lead = await seedLead(product, seed);
      await search(lead, { company: "orbit.example", name: "Robin Orbit" });
      await expect(edit(lead, { company: null, name: null })).resolves.toMatchObject({
        contact: { foundFrom: "name_and_company" },
        contactSearch: "available",
      });
      const shared = await personAt(url);

      const requests = answerEmail();
      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example", foundFrom: "name_and_company" },
      });

      expect(requests).toHaveLength(1);
      await expect(personAt(url)).resolves.toEqual(shared);
      await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject({ email: "robin@orbit.example" });
    },
  );

  it.each([
    { answered: [X_URL], person: "who has only an X account", stored: X_URL },
    { answered: [], person: "without a profile", stored: null },
  ])(
    "does not store somebody $person under a LinkedIn address that was only typed",
    async ({ answered, stored }) => {
      answerContact({ social_urls: answered });
      const lead = await seedLead(product, FROM_FORUM);

      await search(lead, {
        company: "orbit.example",
        linkedinUrl: MEMBER_URL,
        name: "Robin Orbit",
      });

      await expect(personAt(MEMBER_URL)).resolves.toBeNull();
      expect((await storedLead(lead.id)).contactPerson?.profileUrl ?? null).toBe(stored);
    },
  );

  it("stores somebody without a profile under the address that led to them", async () => {
    answerContact({ social_urls: [] });
    const lead = await seedLead(product, FROM_FORUM);

    await expect(search(lead, { ...TYPED_ON_X, linkedinUrl: MEMBER_URL })).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
    });
    await expect(personAt(MEMBER_URL)).resolves.not.toBeNull();
  });

  it("stores nothing that was typed on a shared person or company", async () => {
    answerContact({ current_role: null, social_urls: [LINKEDIN_URL] });
    const lead = await seedLead(product, FROM_FORUM);

    await search(lead, { company: "Orbit Secret Labs", name: "Robin Q. Orbit" });
    await edit(lead, {
      email: "private@orbit.example",
      position: "Secret position",
      xUrl: "@robin_secret",
    });

    const shared = JSON.stringify([
      await prisma.person.findMany(),
      await prisma.company.findMany(),
      await prisma.signal.findMany(),
    ]);
    expect(shared).not.toMatch(/secret|private|Robin Q\./i);
  });

  it("links a person who was found not long ago without asking again", async () => {
    const requests = answerEmail();
    await search(await seedLead(strangerProduct, FROM_LINKEDIN));
    const lead = await seedLead(product, FROM_FORUM);

    await expect(search(lead, { linkedinUrl: LINKEDIN_URL })).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
    });
    expect(requests).toHaveLength(1);
  });

  it("keeps the found person, and pays once, when another detail fits them", async () => {
    const requests = answerContact({ email: null, social_urls: [X_URL] });
    const lead = await seedLead(product, FROM_FORUM);
    await search(lead, NAME_AND_COMPANY);

    await expect(search(lead, { name: "Robin Q. Orbit" })).resolves.toMatchObject({
      contact: { foundFrom: "added_details" },
      contactSearch: "no_email",
      role: "Operations Director",
    });
    expect(requests).toHaveLength(1);
  });

  it("takes the found person off as soon as another profile is searched", async () => {
    answerEmail();
    const lead = await seedLead(product, FROM_FORUM);
    await search(lead, { linkedinUrl: LINKEDIN_URL });

    await expect(
      click(lead, { linkedinUrl: "linkedin.com/in/other-robin" }),
    ).resolves.toMatchObject({
      contact: { email: null, foundFrom: null },
      contactSearch: "searching",
      name: "late_payer_7",
    });
  });

  it("adds to a person Huglead already knows only what is missing", async () => {
    answerEmail();
    await seedLead(strangerProduct, {
      ...FROM_LINKEDIN,
      person: { ...FROM_LINKEDIN.person, company: "Orbit", role: "Studio owner" },
    });
    const lead = await seedLead(product, FROM_FORUM);

    await expect(search(lead, { linkedinUrl: LINKEDIN_URL })).resolves.toMatchObject({
      contact: { email: "robin@orbit.example", foundFrom: "added_details" },
      name: "Robin Orbit",
      role: "Studio owner",
    });
    await expect(prisma.person.count()).resolves.toBe(2);
  });

  it("takes a person off whose details no longer allow a search", async () => {
    answerContact();
    const lead = await seedLead(product, FROM_FORUM);
    await search(lead, { company: "orbit.example", name: "Robin Orbit" });
    await expect(edit(lead, { company: null })).resolves.toMatchObject({
      contact: { foundFrom: "added_details" },
    });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { edited: { name: "Robin Orbit" }, foundFrom: null },
      contactSearch: "needs_details",
    });
  });

  it.each([
    {
      other: "a namesake elsewhere",
      person: { current_role: { title: "Chef", organization: { name: "Nova" } } },
      score: 89,
    },
    { other: "another name", person: { name: { full: "Kim Comet" } }, score: 99 },
    { other: "a weak match", person: {}, score: 79 },
    { other: "nobody with a profile", person: { social_urls: [] }, score: 95 },
  ])("attaches nobody when the answer is $other", async ({ person, score }) => {
    answerContact(person, score);
    const lead = await seedLead(product, FROM_FORUM);

    await expect(
      search(lead, { company: "orbit.example", name: "Robin Orbit" }),
    ).resolves.toMatchObject({
      contact: { edited: { company: "orbit.example", name: "Robin Orbit" }, foundFrom: null },
      contactSearch: "not_found",
    });
    await expect(prisma.person.count()).resolves.toBe(1);
  });

  it("does not attach someone when the details changed while the vendor answered", async () => {
    const lead = await seedLead(product, FROM_FORUM);
    routeFetch(EMAIL_FINDER_URL, async () => {
      await edit(lead, { linkedinUrl: "linkedin.com/in/kim-comet" });
      return emailAnswer();
    });

    await expect(search(lead, { linkedinUrl: LINKEDIN_URL })).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: "https://linkedin.com/in/kim-comet" }, foundFrom: null },
      contactSearch: "available",
    });
  });

  it.each([
    { answer: "finds them again", isAnswered: true },
    { answer: "gets no answer", isAnswered: false },
  ])("keeps a person off who is taken off while another search $answer", async ({ isAnswered }) => {
    answerContact({ email: null, social_urls: [X_URL] });
    const lead = await seedLead(product, FROM_FORUM);
    await search(lead, { company: "orbit.example", name: "Robin Orbit" });
    await ageContactSearches();
    let searches = 0;
    routeFetch(PEOPLE_ENRICH_URL, async () => {
      searches += 1;
      await takeOff(lead);
      return isAnswered ? foundRobin({ social_urls: [X_URL] }) : Response.error();
    });

    for (let clicks = 0; clicks < 2; clicks += 1) {
      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: null, foundFrom: null },
        contactSearch: "wrong_person",
        name: "Robin Orbit",
      });
    }

    expect(searches).toBe(1);
  });

  it.each([
    { answer: foundRobin, body: NAME_AND_COMPANY, seed: FROM_FORUM, who: "a person" },
    {
      answer: () => Response.error(),
      body: NAME_AND_COMPANY,
      seed: FROM_FORUM,
      who: "nobody",
    },
    {
      answer: () => Response.json({ results: [EMPLOYEE] }),
      body: {},
      seed: FROM_COMPANY,
      who: "an employee",
    },
  ])("ends quietly when it finds $who for a lead that is gone", async ({ answer, body, seed }) => {
    const lead = await seedLead(product, seed);

    for (const url of [PEOPLE_ENRICH_URL, PEOPLE_SEARCH_URL]) {
      routeFetch(url, async () => {
        await prisma.lead.delete({ where: { id: lead.id } });
        return answer();
      });
    }

    answerFetch(linkedInProfileCall(LINKEDIN_URL), () => linkedInAnswer({ firstName: "Robin" }));
    await click(lead, body);

    await expect(runJobs()).resolves.toEqual(["acknowledged"]);
    await expect(prisma.lead.count()).resolves.toBe(0);
  });

  it("offers a profile from the person's own bio, and neither saves nor searches it", async () => {
    const headline = "Studio owner. More on https://www.linkedin.com/in/Robin-Orbit/ and x.com/rob";
    const lead = await seedLead(product, {
      ...FROM_FORUM,
      person: { ...FROM_FORUM.person, headline },
    });

    await expect(read(lead)).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: null }, suggestedProfileUrl: LINKEDIN_URL },
      contactSearch: "needs_details",
      profiles: { linkedin: null },
    });
    await expectRefused(
      await call("POST", lead, "/contact-lookup", {}),
      errors.CONTACT_DETAILS_NEEDED,
    );

    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
    await expect(read(lead)).resolves.toMatchObject({ contact: { suggestedProfileUrl: null } });

    await prisma.person.updateMany({ data: { headline: "Find me on x.com/rob" } });
    await expect(read(lead)).resolves.toMatchObject({
      contact: { suggestedProfileUrl: "https://x.com/rob" },
    });
  });
});

describe("finding someone at a company (integration)", () => {
  it("fills in the person first, and their email only after a second click", async () => {
    const searches = answerEmployees(EMPLOYEE);
    answerFetch(linkedInProfileCall(LINKEDIN_URL), () =>
      linkedInAnswer({ firstName: "Robin", lastName: "Orbit", photo: PHOTO }),
    );
    const requests = answerEmail();
    const lead = await seedCompanyLead();

    await expect(read(lead)).resolves.toMatchObject({
      contact: { canTypeCompany: false, isCompanyOnly: true },
      contactSearch: "available",
    });
    await expect(search(lead)).resolves.toMatchObject({
      name: "Robin Orbit",
      contact: { email: null, foundFrom: "company", isCompanyOnly: false },
      contactSearch: "available",
      hasPerson: true,
      photoUrl: expect.stringContaining(`${env.CDN_URL}/people/`),
      role: "Operations lead",
    });
    expect(searches).toHaveLength(1);
    expect(requests).toEqual([]);
    await expect(costs(employee.operation)).resolves.toEqual([
      { costMicros: 20_000, leadId: lead.id, units: 10 },
    ]);

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: "robin@orbit.example" },
      contactSearch: null,
    });
  });

  it("takes a wrong person off, pays for no second search, and later finds only someone else", async () => {
    const searches = answerEmployees(EMPLOYEE);
    answerFetch(linkedInProfileCall(LINKEDIN_URL), () => linkedInAnswer({ firstName: "Robin" }));
    const lead = await seedCompanyLead();
    await search(lead);
    await prisma.lead.update({
      where: { id: lead.id },
      data: { messages: { direct: written("Worth a look?"), reply: written("Happens to us.") } },
    });

    const taken = {
      name: "Orbit",
      contact: { foundFrom: null, isCompanyOnly: true },
      contactSearch: "wrong_person",
      hasPerson: false,
    };
    await expect(takeOff(lead)).resolves.toMatchObject(taken);
    await expect(search(lead)).resolves.toMatchObject(taken);
    expect(searches).toHaveLength(1);
    expect(Object.keys((await storedLead(lead.id)).messages)).toEqual(["reply"]);
    await expect(personAt(LINKEDIN_URL)).resolves.not.toBeNull();

    await ageContactSearches();
    await expect(search(lead)).resolves.toMatchObject({ ...taken, name: "Orbit" });

    await ageContactSearches();
    answerEmployees(EMPLOYEE, { ...EMPLOYEE, name: "Kim Comet", profiles: [KIM_URL] });
    answerFetch(linkedInProfileCall(KIM_URL), () => linkedInAnswer({ firstName: "Kim" }));
    await expect(search(lead)).resolves.toMatchObject({
      contact: { foundFrom: "company" },
      profiles: { linkedin: { url: KIM_URL } },
    });
  });

  it("lets somebody who is added replace the person found there, who comes back for free", async () => {
    const searches = answerEmployees(EMPLOYEE);
    answerFetch(linkedInProfileCall(LINKEDIN_URL), () => linkedInAnswer({ firstName: "Robin" }));
    const requests = answerEmail(KIM);
    const lead = await seedCompanyLead();
    await search(lead);
    await expect(search(lead, { linkedinUrl: KIM_URL })).resolves.toMatchObject({
      contact: { foundFrom: "added_details" },
      name: "Kim Comet",
    });
    expect((await storedLead(lead.id)).personId).toBeNull();

    const nobody = { contact: { isCompanyOnly: true }, name: "Orbit" };
    await expect(takeOff(lead)).resolves.toMatchObject({ ...nobody, contactSearch: "available" });
    await expect(search(lead)).resolves.toMatchObject({
      contact: { foundFrom: "company" },
      profiles: { linkedin: { url: LINKEDIN_URL } },
    });
    await expect(takeOff(lead)).resolves.toMatchObject({
      ...nobody,
      contactSearch: "wrong_person",
    });
    await search(lead);
    expect([searches.length, requests.length]).toEqual([1, 1]);
  });

  it("keeps a profile that may be another person's when the one found there is taken off", async () => {
    answerEmployees({ ...EMPLOYEE, profiles: [MEMBER_URL] });
    answerFetch(linkedInProfileCall(MEMBER_URL), () => linkedInAnswer({ firstName: "Robin" }));
    const requests = answerEmail(KIM);
    const lead = await seedCompanyLead();
    await search(lead);
    await expect(edit(lead, { linkedinUrl: KIM_URL })).resolves.toMatchObject({
      contact: { foundFrom: "company" },
    });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: KIM_URL }, foundFrom: null },
      contactSearch: "available",
    });
    await expect(search(lead)).resolves.toMatchObject({
      contact: { foundFrom: "added_details" },
      name: "Kim Comet",
    });
    expect(requests).toHaveLength(1);
  });

  it("puts nobody in the place of somebody who is added while it searches", async () => {
    const lead = await seedCompanyLead();
    let searches = 0;
    routeFetch(PEOPLE_SEARCH_URL, async () => {
      searches += 1;
      await edit(lead, { linkedinUrl: KIM_URL });
      return Response.json({ results: [EMPLOYEE] }, { headers: { "X-Credits-Used": "10" } });
    });
    answerFetch(linkedInProfileCall(LINKEDIN_URL), () => linkedInAnswer({ firstName: "Robin" }));

    await expect(search(lead)).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: KIM_URL }, foundFrom: null },
      contactSearch: "available",
      name: "Orbit",
    });

    await edit(lead, { linkedinUrl: null });
    await expect(search(lead)).resolves.toMatchObject({ contact: { foundFrom: "company" } });
    expect(searches).toBe(1);
  });

  it("remembers that nobody was found, and that the profile could not be read", async () => {
    const searches = answerFetch(PEOPLE_SEARCH_URL, () => Response.json({ results: [] }));
    const lead = await seedCompanyLead();
    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "not_found" });
    await search(lead);
    expect(searches).toHaveLength(1);

    await prisma.lead.updateMany({ data: { contactSearchedAt: null, contactSearches: {} } });
    answerFetch(PEOPLE_SEARCH_URL, () => Response.json({ results: [EMPLOYEE] }));
    answerFetch(
      linkedInProfileCall(LINKEDIN_URL),
      () => new Response(null, { status: httpStatus.SERVICE_UNAVAILABLE }),
    );
    await expect(search(lead)).resolves.toMatchObject({ name: "Robin Orbit", hasPerson: true });
  });

  it("pays for one search when storing the person fails and the job runs again", async () => {
    const requests = answerContact();
    const searches = answerFetch(PEOPLE_SEARCH_URL, () => Response.json({ results: [EMPLOYEE] }));
    answerFetch(linkedInProfileCall(LINKEDIN_URL), () => linkedInAnswer({ firstName: "Robin" }));
    const lead = await seedCompanyLead();
    vi.spyOn(repositories.person, "upsert").mockRejectedValueOnce(new Error("D1 is down"));
    await click(lead);
    const [job] = sentJobs.splice(0);

    await deliverJobs(job === undefined ? [] : [job]);
    await deliverJobs(job === undefined ? [] : [job]);

    expect(searches).toHaveLength(1);
    expect(requests).toEqual([]);
    await expect(read(lead)).resolves.toMatchObject({
      contactSearch: "available",
      hasPerson: true,
    });
  });
});

describe("people who asked to be removed (integration)", () => {
  it("accepts no removed profile", async () => {
    const requests = answerContact();
    const lead = await seedLead(product, FROM_FORUM);
    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
    await repositories.removedPerson.add(profileHash(X_URL));

    for (const body of [{ linkedinUrl: LINKEDIN_URL }, { xUrl: "@Robin_Orbit" }]) {
      await expectRefused(await call("PATCH", lead, "/contact", body), errors.PROFILE_UNAVAILABLE);
      await expectRefused(
        await call("POST", lead, "/contact-lookup", { ...body, name: "Robin Orbit" }),
        errors.PROFILE_UNAVAILABLE,
      );
    }

    expect(requests).toEqual([]);
  });

  it.each([{}, { linkedinUrl: MEMBER_URL }])(
    "stores nobody whose other profile, named only in the answer, was removed: %o",
    async (profile) => {
      answerContact({ social_urls: [X_URL] });
      await repositories.removedPerson.add(profileHash(X_URL));
      const lead = await seedLead(product, FROM_FORUM);
      const details = { company: "Orbit", name: "Robin Orbit", ...profile };

      await expect(search(lead, details)).resolves.toMatchObject({
        contact: { foundFrom: null },
        contactSearch: "not_found",
      });
      await expect(prisma.person.count()).resolves.toBe(1);
    },
  );

  it.each([
    { body: TYPED_ON_X, seed: FROM_FORUM, whose: "the added" },
    { body: {}, seed: NAMED_ON_X, whose: "the lead's own" },
  ])(
    "deletes the lead when the vendor says that $whose profile belongs to them",
    async ({ body, seed }) => {
      answerContact();
      await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
      const lead = await seedLead(product, seed);

      await click(lead, body);
      await runJobs();

      expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
      await expect(personAt(X_URL)).resolves.toBeNull();
    },
  );

  it("deletes a person removed while the vendor answers, with the lead that points to them", async () => {
    const lead = await seedLead(product, FROM_FORUM);
    routeFetch(PEOPLE_ENRICH_URL, async () => {
      await removePerson(X_URL);
      return foundRobin();
    });

    await click(lead, TYPED_ON_X);
    await runJobs();

    expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
    await expect(personAt(X_URL)).resolves.toBeNull();
  });

  it("keeps no employee who was removed while their profile was read", async () => {
    answerFetch(PEOPLE_SEARCH_URL, () => Response.json({ results: [EMPLOYEE] }));
    routeFetch(linkedInProfileCall(LINKEDIN_URL), async () => {
      await removePerson(LINKEDIN_URL);
      return linkedInAnswer({ firstName: "Robin", lastName: "Orbit" });
    });
    const lead = await seedCompanyLead();

    await click(lead);
    await runJobs();

    await expect(personAt(LINKEDIN_URL)).resolves.toBeNull();
  });

  it.each([
    { how: "a search", searched: true },
    { how: "an added address", searched: false },
  ])("deletes the leads that point to them by $how, and no other", async ({ searched }) => {
    answerEmail();
    const lead = await seedLead(product, FROM_FORUM);
    const kept = await seedLead(product, { lead: { status: "ready" } });
    await (searched
      ? search(lead, { linkedinUrl: LINKEDIN_URL })
      : edit(lead, { linkedinUrl: LINKEDIN_URL }));

    await removePerson(LINKEDIN_URL);

    await expect(prisma.lead.findMany({ select: { id: true } })).resolves.toEqual([
      { id: kept.id },
    ]);
  });
});

it("keeps the found person of a lead when unused people are deleted", async () => {
  answerEmail();
  const lead = await seedLead(product, FROM_FORUM);
  await search(lead, { linkedinUrl: LINKEDIN_URL });
  await repositories.person.upsert(`https://x.com/${randomUUID().slice(0, 8)}`, {
    company: null,
    email: null,
    enrichedAt: null,
    location: null,
    name: null,
    role: null,
  });
  const later = new Date(Date.now() + time.ONE_DAY);
  const unused = await repositories.person.listWithoutLead({
    after: "",
    limit: 10,
    updatedBefore: later,
  });
  await repositories.person.deleteWithoutLead(
    (await prisma.person.findMany()).map(({ id }) => id),
    later,
  );

  expect(unused).toHaveLength(1);
  expect((await storedLead(lead.id)).contactPerson).toMatchObject({ profileUrl: LINKEDIN_URL });
});
