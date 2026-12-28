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
import { answerFetch, installFetchRoutes, routeFetch, urlOf } from "../helpers/fetch-routes.js";
import {
  ageContactSearches,
  answerContact,
  answerEmail,
  answerNobody,
  answerNoEmail,
  answerPeopleAtOrbit,
  emailAnswer,
  peopleAnswer,
  personAtOrbit,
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
  answerLinkedIn,
  EMAIL_FINDER_URL,
  LINKEDIN_URL,
  MEMBER_URL,
  PEOPLE_AT_COMPANY_URL,
  PEOPLE_ENRICH_URL,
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
const { sendLeadsWithoutFacts } = await import("../../src/engine/leads-without-facts.js");
const { profileHash, removePerson } = await import("../../src/engine/person.js");

const web = sessionClient(app, mockGetSession);
const NINETY_DAYS = 3 * time.THIRTY_DAYS;
const { contact, requestLifetimeMs, startsPerDay } = engineConstants.contactSearch;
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
    kind: "launch",
    source: "web",
  },
};
const KIM_URL = "https://linkedin.com/in/kim-comet";
const KIM = { email: "kim@nova.example", first_name: "Kim", last_name: "Comet" };
const ROBIN_AT_ORBIT = personAtOrbit();
const AT_GLOBEX = { company: "Globex", company_domain: "globex.example" };
const KIM_AT_ORBIT = personAtOrbit({
  name: "Kim Comet",
  profile_url: `${KIM_URL}/`,
  title: "Co-Founder",
});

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
  vi.useRealTimers();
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
      answer: () => peopleAnswer([ROBIN_AT_ORBIT]),
      body: {},
      seed: FROM_COMPANY,
      who: "somebody at the company",
    },
  ])("ends quietly when it finds $who for a lead that is gone", async ({ answer, body, seed }) => {
    const lead = await seedLead(product, seed);

    for (const url of [PEOPLE_ENRICH_URL, PEOPLE_AT_COMPANY_URL]) {
      routeFetch(url, async () => {
        await prisma.lead.delete({ where: { id: lead.id } });
        return answer();
      });
    }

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
  function requestedUrls(): string[] {
    return vi.mocked(fetch).mock.calls.map(([input]) => urlOf(input));
  }

  async function paid(): Promise<number[]> {
    return (await costs()).map(({ costMicros }) => costMicros).toSorted((a, b) => a - b);
  }

  it("shows a person and their email after one click and two requests", async () => {
    const searches = answerPeopleAtOrbit(ROBIN_AT_ORBIT);
    const finds = answerEmail();
    const lead = await seedCompanyLead();
    env.CONTEXT_DEV_API_KEY = undefined;

    await expect(read(lead)).resolves.toMatchObject({
      contact: { canTypeCompany: false, isCompanyOnly: true },
      contactSearch: "available",
    });
    await expect(click(lead)).resolves.toMatchObject({ contactSearch: "searching" });
    await runJobs();

    await expect(read(lead)).resolves.toMatchObject({
      company: "Orbit",
      contact: {
        email: "robin@orbit.example",
        emailAt: { kind: "company", name: "Orbit" },
        foundFrom: "company",
        isCompanyOnly: false,
      },
      contactSearch: null,
      hasPerson: true,
      location: "Lisbon, Portugal",
      name: "Robin Orbit",
      photoUrl: null,
      profiles: { linkedin: { url: LINKEDIN_URL } },
      role: "Founder & CEO",
    });
    expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL, EMAIL_FINDER_URL]);
    await expect(searches[0]?.json()).resolves.toEqual({
      company_domain: "orbit.example",
      limit: 2,
      title: ["Founder", "CEO", "Co-Founder"],
    });
    await expect(finds[0]?.json()).resolves.toEqual({ linkedin_url: LINKEDIN_URL });
    expect(
      [...searches, ...finds].map(({ headers }) => headers.get("X-Treg-Route-Max-Cost")),
    ).toEqual(["0.004", "0.008"]);
    await expect(paid()).resolves.toEqual([3650, 5000]);
    expect(sentJobs).toEqual([]);
  });

  it.each([
    { first: "an adviser", listed: { title: "Strategic Advisor" } },
    { first: "an investor", listed: { title: "Angel Investor" } },
    { first: "a board member", listed: { title: "Board Member" } },
    { first: "somebody with a member id alone", listed: { profile_url: MEMBER_URL } },
    { first: "somebody without a profile", listed: { profile_url: null } },
    { first: "a CEO who founded nothing", listed: { title: "CEO" } },
    { first: "a founder", listed: { title: "Founder" }, title: "CEO, Operations" },
    { first: "an adviser to the CEO", listed: { title: "Advisor to the CEO" }, title: "CEO" },
    { first: "a founder's associate", listed: { title: "Founder’s Associate" }, title: "CEO" },
    { first: "a former founder", listed: { title: "Former Co-Founder" }, title: "CEO" },
    { first: "the founder of another company", listed: AT_GLOBEX },
    {
      first: "the founder of a namesake elsewhere",
      listed: { company_domain: "orbit-foods.example" },
    },
    { first: "somebody without a company", listed: { company: null, company_domain: null } },
  ])(
    "shows who fits better when the answer lists $first first",
    async ({ listed, title = "Co-Founder" }) => {
      answerPeopleAtOrbit(personAtOrbit(listed), { ...KIM_AT_ORBIT, title });
      const finds = answerEmail(KIM);

      await expect(search(await seedCompanyLead())).resolves.toMatchObject({
        contact: { email: KIM.email, foundFrom: "company" },
        name: "Kim Comet",
        role: title,
      });
      expect(finds).toHaveLength(1);
    },
  );

  it.each([
    { listed: { company_domain: null }, names: "only its name" },
    { listed: { company: "Orbit, Inc.", company_domain: null }, names: "its full legal name" },
    { listed: { company: null }, names: "only its website" },
    { listed: { company_domain: "https://www.orbit.example/" }, names: "its website's address" },
  ])("knows the company when the answer gives $names", async ({ listed }) => {
    answerPeopleAtOrbit(personAtOrbit(listed));
    answerEmail();

    await expect(search(await seedCompanyLead())).resolves.toMatchObject({
      company: listed.company ?? "Orbit",
      contact: {
        email: "robin@orbit.example",
        emailAt: { kind: "company" },
        foundFrom: "company",
      },
      contactSearch: null,
      name: "Robin Orbit",
      role: "Founder & CEO",
    });
  });

  it.each([
    { asked: "careers.orbit.example", given: { company_domain: "orbit.example" }, isSame: true },
    { asked: "orbit.example", given: { company_domain: "uk.orbit.example" }, isSame: true },
    { asked: "orbit.example", given: { company_domain: null }, isSame: true },
    { asked: "nova.example", given: { company_domain: null }, isSame: false },
    { asked: "orbit.wordpress.com", given: { company_domain: "wordpress.com" }, isSame: false },
    { asked: "orbit.example", given: { company_domain: "github.com" }, isSame: false },
  ])("asks at $asked and takes somebody at $given: $isSame", async ({ asked, given, isSame }) => {
    answerPeopleAtOrbit(personAtOrbit(given));
    const finds = answerEmail();
    const lead = await seedLead(product, {
      lead: { ...FROM_COMPANY.lead, personKey: `company:${asked}` },
      signal: { ...FROM_COMPANY.signal, companyDomain: asked, companyName: null },
    });

    await expect(search(lead)).resolves.toMatchObject(
      isSame
        ? { companyDetails: { website: `https://${asked}/` }, name: "Robin Orbit" }
        : { contactSearch: "not_found", hasPerson: false },
    );
    expect(finds).toHaveLength(isSame ? 1 : 0);
  });

  it.each([
    {
      answer: "only side seats",
      respond: () =>
        peopleAnswer([
          personAtOrbit({ title: "Advisor to the CEO" }),
          { ...KIM_AT_ORBIT, title: "Investor and Board Member" },
        ]),
    },
    {
      answer: "only people at another company",
      respond: () => peopleAnswer([personAtOrbit(AT_GLOBEX), { ...KIM_AT_ORBIT, ...AT_GLOBEX }]),
    },
    { answer: "an empty list", respond: () => peopleAnswer([], 0) },
    {
      answer: "no result",
      respond: () =>
        Response.json({ output: { found: false } }, { headers: { "X-Treg-Cost-Micro": "0" } }),
    },
    { answer: "a 404", respond: () => Response.json({}, { status: httpStatus.NOT_FOUND }) },
    {
      answer: "a charged answer that can't be read",
      reports: 1,
      respond: () => peopleAnswer([{ name: "Robin Orbit", title: "Founder" }]),
    },
  ])(
    "says for 90 days that nobody was found after $answer, and buys no second search",
    async ({ reports = 0, respond }) => {
      const searches = answerFetch(PEOPLE_AT_COMPANY_URL, respond);
      const lead = await seedCompanyLead();
      const nobody = { contact: { isCompanyOnly: true }, contactSearch: "not_found" };

      await expect(search(lead)).resolves.toMatchObject(nobody);
      await expect(search(lead)).resolves.toMatchObject(nobody);
      expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL]);
      expect(mockReportError).toHaveBeenCalledTimes(reports);
      await expect(prisma.person.count()).resolves.toBe(0);

      await ageContactSearches();
      await expect(search(lead)).resolves.toMatchObject(nobody);
      expect(searches).toHaveLength(2);
    },
  );

  it("keeps the person when they have no email, and searches neither again", async () => {
    answerPeopleAtOrbit(ROBIN_AT_ORBIT);
    answerNoEmail();
    const lead = await seedCompanyLead();
    const found = {
      contact: { email: null, foundFrom: "company", isCompanyOnly: false },
      contactSearch: "no_email",
      name: "Robin Orbit",
    };

    await expect(search(lead)).resolves.toMatchObject(found);
    await expect(search(lead)).resolves.toMatchObject(found);
    expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL, EMAIL_FINDER_URL]);
  });

  it("leads from a wrong person to the next one of the same answer, and never back", async () => {
    const searches = answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    answerEmail();
    const lead = await seedCompanyLead();
    await expect(search(lead)).resolves.toMatchObject({ name: "Robin Orbit" });
    await prisma.lead.update({
      where: { id: lead.id },
      data: { messages: { direct: written("Worth a look?"), reply: written("Happens to us.") } },
    });

    const nobody = {
      contact: { email: null, foundFrom: null, isCompanyOnly: true },
      hasPerson: false,
      name: "Orbit",
    };
    await expect(takeOff(lead)).resolves.toMatchObject({ ...nobody, contactSearch: "available" });
    expect(Object.keys((await storedLead(lead.id)).messages)).toEqual(["reply"]);
    await expect(personAt(LINKEDIN_URL)).resolves.not.toBeNull();

    answerEmail(KIM);
    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: KIM.email, foundFrom: "company" },
      profiles: { linkedin: { url: KIM_URL } },
    });

    const taken = { ...nobody, contactSearch: "wrong_person" };
    await expect(takeOff(lead)).resolves.toMatchObject(taken);
    await expect(search(lead)).resolves.toMatchObject(taken);
    expect(searches).toHaveLength(1);

    await ageContactSearches();
    await expect(search(lead)).resolves.toMatchObject(taken);
    expect(searches).toHaveLength(2);
  });

  it("still offers a search after a wrong person who was found 90 days ago", async () => {
    const searches = answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    answerEmail();
    const lead = await seedCompanyLead();
    await search(lead);
    await ageContactSearches();

    await expect(takeOff(lead)).resolves.toMatchObject({ contactSearch: "available" });
    await expect(search(lead)).resolves.toMatchObject({
      contact: { foundFrom: "company" },
      profiles: { linkedin: { url: KIM_URL } },
    });
    expect(searches).toHaveLength(2);
  });

  it("still offers a search after a wrong person from the free preview", async () => {
    const searches = answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    answerEmail(KIM);
    const lead = await seedLead(product, {
      ...FROM_COMPANY,
      person: { name: "Robin Orbit", profileUrl: LINKEDIN_URL },
    });

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { isCompanyOnly: true },
      contactSearch: "available",
    });
    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: KIM.email, foundFrom: "company" },
    });
    expect(searches).toHaveLength(1);
  });

  it("lets somebody who is added replace the person found there, who comes back for free", async () => {
    const searches = answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    answerNoEmail();
    const lead = await seedCompanyLead();
    await search(lead);
    const finds = answerEmail(KIM);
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
    expect([searches.length, finds.length]).toEqual([1, 1]);
  });

  it("keeps a profile that may be another person's when the one found there is taken off", async () => {
    const requests = answerEmail(KIM);
    const lead = await seedCompanyLead();
    const { id } = await prisma.person.create({
      data: { enrichedAt: new Date(), name: "Robin Orbit", profileUrl: MEMBER_URL },
    });
    await prisma.lead.update({ data: { personId: id }, where: { id: lead.id } });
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
    routeFetch(PEOPLE_AT_COMPANY_URL, async () => {
      searches += 1;
      await edit(lead, { linkedinUrl: KIM_URL });
      return peopleAnswer([ROBIN_AT_ORBIT]);
    });
    const finds = answerEmail();

    await expect(search(lead)).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: KIM_URL }, foundFrom: null },
      contactSearch: "available",
      name: "Orbit",
    });
    expect(finds).toEqual([]);

    await edit(lead, { linkedinUrl: null });
    await expect(search(lead)).resolves.toMatchObject({ contact: { foundFrom: "company" } });
    expect(searches).toBe(1);
  });

  it("looks for no email once the lead was put aside", async () => {
    const lead = await seedCompanyLead();
    routeFetch(PEOPLE_AT_COMPANY_URL, async () => {
      await prisma.lead.update({ data: { status: "rejected" }, where: { id: lead.id } });
      return peopleAnswer([ROBIN_AT_ORBIT]);
    });

    await click(lead);
    await runJobs();

    expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL]);
    expect((await storedLead(lead.id)).contactRequestedAt).toBeNull();
  });

  it("keeps what is stored about somebody Huglead knows, and buys their profile neither now nor later", async () => {
    const known = { company: "Nova", email: "robin@nova.example", name: "R. Orbit", role: "Owner" };
    await prisma.person.create({ data: { ...known, profileUrl: LINKEDIN_URL } });
    await prisma.person.create({ data: { name: "Kim C.", profileUrl: KIM_URL } });
    answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    answerNoEmail();
    const lead = await seedCompanyLead();

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: known.email, foundFrom: "company" },
      name: known.name,
      role: known.role,
    });
    await takeOff(lead);
    await expect(search(lead)).resolves.toMatchObject({
      company: "Orbit",
      name: "Kim C.",
      role: "Co-Founder",
    });
    await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject(known);

    await prisma.lead.updateMany({ data: { createdAt: new Date(0) } });
    await prisma.person.updateMany({ data: { updatedAt: new Date(0) } });
    await sendLeadsWithoutFacts();
    expect(sentJobs).toEqual([]);
    expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL, EMAIL_FINDER_URL]);
  });

  it.each([
    { known: "read long ago", dates: { enrichedAt: new Date(Date.now() - NINETY_DAYS) } },
    { known: "stored long ago", dates: { createdAt: new Date(Date.now() - NINETY_DAYS) } },
  ])("takes the new job of somebody who was $known, and keeps their email", async ({ dates }) => {
    const nova = await prisma.company.create({ data: { domain: "nova.example", name: "Nova" } });
    await prisma.person.create({
      data: {
        ...dates,
        company: "Nova",
        companyId: nova.id,
        email: "robin@nova.example",
        name: "R. Orbit",
        profileUrl: LINKEDIN_URL,
        role: "Head of Sales",
      },
    });
    answerPeopleAtOrbit(ROBIN_AT_ORBIT);

    await expect(search(await seedCompanyLead())).resolves.toMatchObject({
      company: "Orbit",
      contact: {
        email: "robin@nova.example",
        emailAt: { kind: "other_company", name: "Nova" },
        foundFrom: "company",
      },
      name: "R. Orbit",
      role: "Founder & CEO",
    });
    expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL]);
  });

  it("leaves the profile of both people to be read once they are leads themselves", async () => {
    answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    answerNoEmail();
    await search(await seedCompanyLead());

    for (const [slug, profileUrl] of [
      ["robin-orbit", LINKEDIN_URL],
      ["kim-comet", KIM_URL],
    ] as const) {
      const reads = answerLinkedIn(
        { headline: "Builds Orbit", publicIdentifier: slug },
        profileUrl,
      );
      const own = await seedLead(strangerProduct, {
        lead: { personKey: profileUrl, status: "ready" },
        signal: { authorProfileUrl: profileUrl, source: "linkedin" },
      });
      await deliverJobs([{ type: "lead.enrich", factsOnly: true, leadId: own.id }]);

      expect(reads).toHaveLength(1);
      await expect(personAt(profileUrl)).resolves.toMatchObject({ headline: "Builds Orbit" });
    }
  });

  it.each([
    { failure: "a timeout", fail: () => Promise.reject(new Error("The operation timed out")) },
    {
      failure: "a 202",
      fail: async () => Response.json({ status: "running" }, { status: httpStatus.ACCEPTED }),
    },
  ])(
    "keeps the person when their email ends in $failure, and tries only the email again",
    async ({ fail }) => {
      const searches = answerPeopleAtOrbit(ROBIN_AT_ORBIT);
      const keys: Array<string | null> = [];
      routeFetch(EMAIL_FINDER_URL, async ({ headers }) => {
        keys.push(headers.get("Idempotency-Key"));
        return keys.length === 1 ? fail() : emailAnswer();
      });
      const lead = await seedCompanyLead();

      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: null, foundFrom: "company", isCompanyOnly: false },
        contactSearch: "failed",
        name: "Robin Orbit",
      });
      await expect(paid()).resolves.toEqual([3650, 8000]);

      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example" },
        contactSearch: null,
      });
      expect(searches).toHaveLength(1);
      expect(keys).toEqual([expect.any(String), keys[0]]);
    },
  );

  it.each([
    {
      cost: 4000,
      failure: "may have been charged",
      fail: () => Promise.reject(new Error("The operation timed out")),
    },
    {
      cost: 0,
      failure: "was refused",
      fail: async () =>
        Response.json(
          { detail: { error: "rate_limited" } },
          { headers: { "X-Treg-Error": "1" }, status: httpStatus.TOO_MANY_REQUESTS },
        ),
    },
  ])(
    "offers another try when the people search $failure, with the same key",
    async ({ cost, fail }) => {
      const keys: Array<string | null> = [];
      routeFetch(PEOPLE_AT_COMPANY_URL, async ({ headers }) => {
        keys.push(headers.get("Idempotency-Key"));
        return keys.length === 1 ? fail() : peopleAnswer([ROBIN_AT_ORBIT]);
      });
      const finds = answerEmail();
      const lead = await seedCompanyLead();

      await click(lead);
      const jobs = sentJobs.splice(0);
      await deliverJobs([...jobs, ...jobs]);
      await expect(read(lead)).resolves.toMatchObject({
        contact: { isCompanyOnly: true },
        contactSearch: "failed",
      });
      await expect(paid()).resolves.toEqual([cost]);
      expect([keys.length, finds.length]).toEqual([1, 0]);

      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example", foundFrom: "company" },
      });
      expect(keys).toEqual([expect.any(String), keys[0]]);
    },
  );

  it.each([
    {
      breakSaving: () => vi.spyOn(repositories.person, "createIfMissing"),
      searches: 2,
      unsaved: "the person was",
    },
    {
      breakSaving: () => vi.spyOn(repositories.person, "update"),
      searches: 2,
      unsaved: "the person's details were",
    },
    {
      breakSaving: () => vi.spyOn(repositories.person, "replaceContactCheck"),
      searches: 1,
      unsaved: "the start of the email search was",
    },
  ])(
    "goes on without paying twice, also after midnight, when $unsaved not saved",
    async ({ breakSaving, searches }) => {
      const keys: Array<string | null> = [];
      routeFetch(PEOPLE_AT_COMPANY_URL, async ({ headers }) => {
        keys.push(headers.get("Idempotency-Key"));
        return peopleAnswer([ROBIN_AT_ORBIT], keys.length === 1 ? 3650 : 0);
      });
      const finds = answerEmail();
      const lead = await seedCompanyLead();
      const midnight = Math.ceil(Date.now() / time.ONE_DAY) * time.ONE_DAY;
      vi.useFakeTimers({ toFake: ["Date"], now: midnight - 30 * time.ONE_SECOND });
      await click(lead);
      const jobs = sentJobs.splice(0);

      breakSaving().mockRejectedValueOnce(new Error("D1 is down"));
      await expect(deliverJobs(jobs)).resolves.toEqual([{ retryAfterSeconds: expect.anything() }]);
      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "searching" });
      vi.setSystemTime(midnight + 30 * time.ONE_SECOND);
      await deliverJobs(jobs);

      await expect(read(lead)).resolves.toMatchObject({
        contact: { email: "robin@orbit.example", foundFrom: "company" },
        contactSearch: null,
      });
      expect(keys).toEqual(Array.from({ length: searches }, () => keys[0]));
      expect(finds).toHaveLength(1);
    },
  );

  it("asks once for the person and once for the email on a double click and a job delivered twice", async () => {
    answerPeopleAtOrbit(ROBIN_AT_ORBIT);
    answerEmail();
    const lead = await seedCompanyLead();

    await Promise.all([click(lead), click(lead)]);
    expect(sentJobs).toHaveLength(1);
    const jobs = sentJobs.splice(0);
    await deliverJobs([...jobs, ...jobs]);
    await runJobs();

    expect(requestedUrls()).toEqual([PEOPLE_AT_COMPANY_URL, EMAIL_FINDER_URL]);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: null });
  });

  it("waits for the email that another lead of the same person is searching", async () => {
    answerPeopleAtOrbit(ROBIN_AT_ORBIT);
    const lead = await seedCompanyLead();
    const other = await seedLead(strangerProduct, FROM_LINKEDIN);
    let finds = 0;
    routeFetch(EMAIL_FINDER_URL, async () => {
      finds += 1;
      await click(lead);
      await runJobs();
      await expect(read(lead)).resolves.toMatchObject({
        contact: { foundFrom: "company" },
        contactSearch: "searching",
      });
      return emailAnswer();
    });

    await search(other);
    expect(sentJobs).toEqual([{ type: "lead.contact", leadId: lead.id }]);
    await runJobs();

    expect(finds).toBe(1);
    await expect(read(lead)).resolves.toMatchObject({ contact: { email: "robin@orbit.example" } });
  });

  it("asks nobody once the month is used up between the click and the search", async () => {
    const lead = await seedCompanyLead();
    await click(lead);
    await prisma.providerUsage.create({
      data: {
        costMicros: contact.monthlyMaxMicros,
        operation: contact.operation,
        productId: product.id,
        provider: "treg",
        units: 1,
      },
    });

    await runJobs();

    expect(requestedUrls()).toEqual([]);
    await expect(paid()).resolves.toEqual([contact.monthlyMaxMicros]);
    await expect(read(lead)).resolves.toMatchObject({
      contact: { isCompanyOnly: true },
      contactSearch: "limit_reached",
    });
    expect((await storedLead(lead.id)).contactSearches).toEqual({});
  });

  it("is offered only with a token, and while both requests fit the month", async () => {
    const spent = {
      costMicros: contact.monthlyMaxMicros - 12_000,
      operation: contact.operation,
      productId: product.id,
      provider: "treg" as const,
      units: 1,
    };
    const { id } = await prisma.providerUsage.create({ data: spent });
    const lead = await seedCompanyLead();
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });

    env.TREG_TOKEN = undefined;
    await expect(click(lead)).resolves.toMatchObject({ contactSearch: "failed" });
    expect(sentJobs).toEqual([]);
    await expect(paid()).resolves.toEqual([spent.costMicros]);

    await prisma.providerUsage.update({
      data: { costMicros: spent.costMicros + 1 },
      where: { id },
    });
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "limit_reached" });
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

  it.each([
    {
      removeFirst: async () => removePerson(LINKEDIN_URL),
      when: "before the search",
    },
    {
      removeFirst: () => {
        const create = repositories.person.createIfMissing.bind(repositories.person);
        vi.spyOn(repositories.person, "createIfMissing").mockImplementationOnce(
          async (profileUrl, data) => {
            await removePerson(LINKEDIN_URL);
            return create(profileUrl, data);
          },
        );
      },
      when: "just before they are stored",
    },
  ])("offers somebody else at a company than a person removed $when", async ({ removeFirst }) => {
    answerPeopleAtOrbit(ROBIN_AT_ORBIT, KIM_AT_ORBIT);
    const finds = answerEmail(KIM);
    const lead = await seedCompanyLead();
    await removeFirst();

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: KIM.email, foundFrom: "company" },
      name: "Kim Comet",
    });
    await expect(personAt(LINKEDIN_URL)).resolves.toBeNull();
    expect(finds).toHaveLength(1);
    await expect(takeOff(lead)).resolves.toMatchObject({ contactSearch: "wrong_person" });
  });

  it("deletes a person at a company who is removed while their email is looked for", async () => {
    answerPeopleAtOrbit(ROBIN_AT_ORBIT);
    routeFetch(EMAIL_FINDER_URL, async () => {
      await removePerson(LINKEDIN_URL);
      return emailAnswer();
    });
    const lead = await seedCompanyLead();

    await click(lead);
    await runJobs();

    expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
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
