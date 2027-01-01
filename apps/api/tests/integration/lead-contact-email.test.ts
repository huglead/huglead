import type { Person } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, type LeadDetailsDto, LeadResponseSchema } from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead, storedLead } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import {
  answerEmail,
  answerNoEmail,
  emailAnswer,
  seedReadyProduct,
} from "../helpers/lead-contacts.js";
import { queueIsFull } from "../helpers/linkedin-answers.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import {
  answerNoPersonSearch,
  EMAIL_FINDER_URL,
  LINKEDIN_URL,
  MEMBER_URL,
  X_URL,
} from "../helpers/person-lookups.js";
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

const { app } = await import("../../src/app.js");
const { engineConstants } = await import("../../src/engine/constants.js");
const { contactTargetOf } = await import("../../src/engine/enrichment/contact-clues.js");
const { findStoredPerson } = await import("../../src/engine/person-lookup.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { profileHash, removePerson } = await import("../../src/engine/person.js");

const web = sessionClient(app, mockGetSession);
const EMAIL = "robin@orbit.example";
const CEILING_MICROS = 8_000;
const NINETY_DAYS = 3 * time.THIRTY_DAYS;

function ownFailure(error: string, status: number): Response {
  return Response.json({ detail: { error } }, { headers: { "X-Treg-Error": "1" }, status });
}
const FORUM_URL = "https://forum.example/members/late_payer_7";
const TYPED = { linkedinUrl: LINKEDIN_URL };

const FROM_LINKEDIN: LeadSeed = {
  lead: { personKey: LINKEDIN_URL, status: "ready" },
  person: { profileUrl: LINKEDIN_URL },
  signal: { authorName: "Robin Orbit", authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
};
const FROM_MEMBER_ID: LeadSeed = {
  lead: { personKey: MEMBER_URL, status: "ready" },
  person: { name: "Robin Orbit", profileUrl: MEMBER_URL },
  signal: { authorName: "Robin Orbit", authorProfileUrl: MEMBER_URL, source: "linkedin" },
};
const FROM_X: LeadSeed = {
  lead: { personKey: X_URL, status: "ready" },
  person: { name: "robin", profileUrl: X_URL },
  signal: { authorHandle: "robin_orbit", authorProfileUrl: X_URL, source: "x" },
};
const FROM_FORUM: LeadSeed = {
  lead: { personKey: FORUM_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: FORUM_URL },
  signal: { authorHandle: "late_payer_7", authorProfileUrl: FORUM_URL, source: "web" },
};
const OWN_OR_TYPED = [
  { body: {}, seed: FROM_LINKEDIN, whose: "the lead's own" },
  { body: TYPED, seed: FROM_FORUM, whose: "a typed" },
];

interface Owned {
  id: string;
  organizationId: string;
}

let organization: OrganizationRoster;
let stranger: OrganizationRoster;
let product: Subscriber;
let strangerProduct: Subscriber;
let otherSearches: Request[][];

async function call(method: string, { id, organizationId }: Owned, rest: string, body?: object) {
  const { member } = organizationId === stranger.organizationId ? stranger : organization;
  return web(member, method, `/organizations/${organizationId}/leads/${id}${rest}`, body);
}

async function detailsIn(response: Response): Promise<LeadDetailsDto> {
  expect(response.status).toBe(httpStatus.OK);
  return LeadResponseSchema.parse(await response.json()).data;
}

async function read(lead: Owned): Promise<LeadDetailsDto> {
  return detailsIn(await call("GET", lead, ""));
}

async function click(lead: Owned, body: object = {}): Promise<LeadDetailsDto> {
  return detailsIn(await call("POST", lead, "/contact-lookup", body));
}

async function edit(lead: Owned, body: object): Promise<LeadDetailsDto> {
  return detailsIn(await call("PATCH", lead, "/contact", body));
}

async function runJobs(): Promise<unknown[]> {
  return deliverJobs(sentJobs.splice(0));
}

async function search(lead: Owned, body?: object): Promise<LeadDetailsDto> {
  await click(lead, body);
  await runJobs();

  return read(lead);
}

async function costs() {
  return prisma.providerUsage.findMany({
    orderBy: { costMicros: "asc" },
    select: { costMicros: true, leadId: true, operation: true, provider: true },
  });
}

async function abandonSearchOf({ id }: Owned): Promise<void> {
  const { requestLifetimeMs } = engineConstants.contactSearch;
  const target = contactTargetOf(await storedLead(id), undefined);

  await prisma.person.updateMany({
    data: {
      contactCheckedAt: new Date(Date.now() - requestLifetimeMs),
      contactClues: target?.hash ?? null,
      contactMatched: null,
    },
    where: { profileUrl: LINKEDIN_URL },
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
  otherSearches = answerNoPersonSearch();
  await resetEngine();
  await prisma.company.deleteMany();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedReadyProduct(organization);
  strangerProduct = await seedReadyProduct(stranger);
});

afterEach(() => {
  vi.useRealTimers();
  expect(otherSearches.flat()).toEqual([]);
  env.TREG_TOKEN = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("finding the email behind a LinkedIn address (integration)", () => {
  it.each([
    { body: {}, foundFrom: null, from: "LinkedIn", seed: FROM_LINKEDIN },
    { body: TYPED, foundFrom: "added_details", from: "X", seed: FROM_X },
    { body: TYPED, foundFrom: "added_details", from: "the web", seed: FROM_FORUM },
  ])(
    "buys the email of a lead from $from with one request, by the address alone",
    async ({ body, foundFrom, seed }) => {
      const requests = answerEmail();
      const lead = await seedLead(product, seed);

      await expect(click(lead, body)).resolves.toMatchObject({ contactSearch: "searching" });
      await runJobs();

      await expect(read(lead)).resolves.toMatchObject({
        contact: {
          email: EMAIL,
          emailAt: { kind: "unconfirmed", name: "orbit.example" },
          foundFrom,
        },
        contactSearch: null,
        name: "Robin Orbit",
        profiles: { linkedin: { url: LINKEDIN_URL } },
      });
      expect(fetch).toHaveBeenCalledOnce();
      expect(requests[0]?.method).toBe("POST");
      await expect(requests[0]?.json()).resolves.toEqual({ linkedin_url: LINKEDIN_URL });
      expect(requests[0]?.headers.get("X-Treg-Route-Max-Cost")).toBe("0.008");
      expect(requests[0]?.headers.has("X-Treg-Route-Prefer")).toBe(false);
      await expect(costs()).resolves.toEqual([
        { costMicros: 5000, leadId: lead.id, operation: "lead.contact", provider: "treg" },
      ]);
    },
  );

  it.each(["invalid", "risky", null])(
    "shows and stores no address whose mail check says %s, and records what it cost",
    async (verdict) => {
      answerEmail({}, { costMicros: 7650, verdict });
      const lead = await seedLead(product, FROM_LINKEDIN);

      await expect(search(lead)).resolves.toMatchObject({
        contact: { email: null },
        contactSearch: "no_email",
      });
      const stored = [await prisma.person.findMany(), await storedLead(lead.id)];
      expect(JSON.stringify(stored)).not.toContain(EMAIL);
      await expect(costs()).resolves.toMatchObject([{ costMicros: 7650 }]);
    },
  );

  it.each(OWN_OR_TYPED)(
    "remembers for 90 days that $whose address has no email, whatever else is typed",
    async ({ body, seed }) => {
      const requests = answerNoEmail();
      const lead = await seedLead(product, seed);

      await expect(search(lead, body)).resolves.toMatchObject({ contactSearch: "no_email" });
      const more = { company: "Orbit", name: "Robin Q. Orbit" };
      await expect(search(lead, more)).resolves.toMatchObject({ contactSearch: "no_email" });
      expect(requests).toHaveLength(1);

      const checkedAt = new Date(Date.now() - NINETY_DAYS);
      const { contactSearches } = await storedLead(lead.id);
      const aged = Object.entries(contactSearches).map(([hash, earlier]) => [
        hash,
        { ...earlier, at: checkedAt.toISOString() },
      ]);
      await prisma.person.updateMany({ data: { contactCheckedAt: checkedAt } });
      await prisma.lead.updateMany({ data: { contactSearches: Object.fromEntries(aged) } });
      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
    },
  );

  it("offers a new search to a person whose old one ended without an email", async () => {
    answerEmail();
    const oldCheck = { contactCheckedAt: new Date(), contactClues: null, contactMatched: null };
    const lead = await seedLead(product, {
      ...FROM_LINKEDIN,
      person: { ...FROM_LINKEDIN.person, ...oldCheck },
    });

    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
    await expect(search(lead)).resolves.toMatchObject({ contact: { email: EMAIL } });
  });

  it("offers no search by a member id alone", async () => {
    const lead = await seedLead(product, FROM_MEMBER_ID);

    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "needs_details" });
    const refused = await call("POST", lead, "/contact-lookup", {});
    expect(refused.status).toBe(httpStatus.BAD_REQUEST);
    expect(ErrorResponseSchema.parse(await refused.json()).message).toBe(
      errors.CONTACT_DETAILS_NEEDED,
    );
  });

  it.each(OWN_OR_TYPED)(
    "says that it could not search $whose address without a token, and charges nothing",
    async ({ body, seed }) => {
      const requests = answerEmail();
      const lead = await seedLead(product, seed);
      env.TREG_TOKEN = undefined;
      await expect(click(lead, body)).resolves.toMatchObject({ contactSearch: "failed" });
      expect(sentJobs).toEqual([]);

      env.TREG_TOKEN = "treg-test-token";
      await click(lead);
      env.TREG_TOKEN = undefined;
      await runJobs();

      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "failed" });
      expect(requests).toEqual([]);
      await expect(costs()).resolves.toMatchObject([{ costMicros: 0 }]);
      expect(mockReportMessage).toHaveBeenCalledWith(expect.any(String), "warning", {
        extra: { missing: ["TREG_TOKEN"] },
      });
    },
  );
});

describe("paying once for one LinkedIn address (integration)", () => {
  it.each(OWN_OR_TYPED)(
    "asks once about $whose address on a double click and a job delivered twice",
    async ({ body, seed }) => {
      const requests = answerEmail();
      const lead = await seedLead(product, seed);

      await Promise.all([click(lead, body), click(lead, body)]);
      expect(sentJobs).toHaveLength(1);
      const jobs = sentJobs.splice(0);
      await deliverJobs([...jobs, ...jobs]);
      await runJobs();

      expect(requests).toHaveLength(1);
      await expect(read(lead)).resolves.toMatchObject({ contact: { email: EMAIL } });
    },
  );

  it.each([
    { answer: "an email", email: EMAIL, output: {}, state: null },
    { answer: "no email", email: null, output: { email: null }, state: "no_email" },
  ])(
    "gives $answer to two organizations that search the same person at once",
    async ({ email, output, state }) => {
      const lead = await seedLead(product, {
        ...FROM_MEMBER_ID,
        person: { linkedinUrl: LINKEDIN_URL, name: "Robin Orbit", profileUrl: MEMBER_URL },
      });
      const other = await seedLead(strangerProduct, FROM_FORUM);
      let calls = 0;
      routeFetch(EMAIL_FINDER_URL, async () => {
        calls += 1;
        await click(other, TYPED);
        await runJobs();
        return emailAnswer(output);
      });

      await click(lead);
      await runJobs();
      await runJobs();

      expect(calls).toBe(1);

      for (const searched of [lead, other]) {
        await expect(read(searched)).resolves.toMatchObject({
          contact: { email },
          contactSearch: state,
        });
      }
    },
  );

  it("says that it searches while another organization asks about the same person", async () => {
    const lead = await seedLead(product, FROM_LINKEDIN);
    const other = await seedLead(strangerProduct, { ...FROM_LINKEDIN, person: undefined });
    await prisma.lead.update({ data: { personId: lead.personId }, where: { id: other.id } });
    const seen: LeadDetailsDto[] = [];
    routeFetch(EMAIL_FINDER_URL, async () => {
      seen.push(await read(other));
      return emailAnswer();
    });

    await search(lead);

    expect(seen).toMatchObject([{ contactSearch: "searching" }]);
    await expect(read(other)).resolves.toMatchObject({ contact: { email: EMAIL } });
  });

  it.each([
    { failure: "a timeout", fail: () => Promise.reject(new Error("The operation timed out")) },
    {
      failure: "a 202",
      fail: async () => Response.json({ status: "running" }, { status: httpStatus.ACCEPTED }),
    },
  ])(
    "counts the ceiling after $failure, and repeats the same request on the same day",
    async ({ fail }) => {
      const keys: Array<string | null> = [];
      const lead = await seedLead(product, FROM_LINKEDIN);
      routeFetch(EMAIL_FINDER_URL, async ({ headers }) => {
        keys.push(headers.get("Idempotency-Key"));
        return keys.length === 1 ? fail() : emailAnswer();
      });

      await click(lead);
      const jobs = sentJobs.splice(0);
      await deliverJobs([...jobs, ...jobs]);

      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "failed" });
      await expect(costs()).resolves.toMatchObject([{ costMicros: CEILING_MICROS }]);
      expect(keys).toHaveLength(1);
      expect(JSON.stringify(mockReportError.mock.calls)).not.toContain("robin");

      await expect(search(lead)).resolves.toMatchObject({ contact: { email: EMAIL } });
      expect(keys).toEqual([expect.any(String), keys[0]]);
      await expect(costs()).resolves.toMatchObject([
        { costMicros: 5000 },
        { costMicros: CEILING_MICROS },
      ]);
    },
  );

  it.each([
    {
      ...{ body: {}, seed: FROM_LINKEDIN, whose: "the lead's own" },
      breakSaving: () => vi.spyOn(repositories.person, "update"),
    },
    {
      ...{ body: TYPED, seed: FROM_FORUM, whose: "a typed" },
      breakSaving: () => vi.spyOn(repositories.person, "createIfMissing"),
    },
  ])(
    "repeats the same request, also after midnight, when the email of $whose address was not saved",
    async ({ body, breakSaving, seed }) => {
      const keys: Array<string | null> = [];
      const lead = await seedLead(product, seed);
      routeFetch(EMAIL_FINDER_URL, async ({ headers }) => {
        keys.push(headers.get("Idempotency-Key"));
        return emailAnswer({}, { costMicros: keys.length === 1 ? 5000 : 0 });
      });
      const midnight = Math.ceil(Date.now() / time.ONE_DAY) * time.ONE_DAY;
      vi.useFakeTimers({ toFake: ["Date"], now: midnight - 30 * time.ONE_SECOND });
      await click(lead, body);
      const jobs = sentJobs.splice(0);

      breakSaving().mockRejectedValueOnce(new Error("D1 is down"));
      await expect(deliverJobs(jobs)).resolves.toEqual([{ retryAfterSeconds: expect.anything() }]);
      await expect(read(lead)).resolves.toMatchObject({ contactSearch: "searching" });
      vi.setSystemTime(midnight + 30 * time.ONE_SECOND);
      await deliverJobs(jobs);

      await expect(read(lead)).resolves.toMatchObject({
        contact: { email: EMAIL },
        contactSearch: null,
      });
      expect(keys).toEqual([expect.any(String), keys[0]]);
      await expect(costs()).resolves.toMatchObject([{ costMicros: CEILING_MICROS }]);
    },
  );

  it.each([
    { body: {}, seed: { ...FROM_LINKEDIN, person: undefined }, where: "the same profile" },
    { body: TYPED, seed: FROM_FORUM, where: "a typed one" },
  ])("takes a search that never ended for no miss, there and by $where", async ({ body, seed }) => {
    const lead = await seedLead(product, FROM_LINKEDIN);
    const other = await seedLead(strangerProduct, seed);
    await abandonSearchOf(lead);

    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
    const requests = answerEmail();
    await expect(search(other, body)).resolves.toMatchObject({ contact: { email: EMAIL } });
    expect(requests).toHaveLength(1);
  });

  it.each<[string, () => Response]>([
    ["rate_limited", () => ownFailure("rate_limited", httpStatus.TOO_MANY_REQUESTS)],
    ["unknown_endpoint", () => ownFailure("unknown_endpoint", httpStatus.NOT_FOUND)],
    ["a full queue", queueIsFull],
  ])("offers another try after a free failure: %s", async (_, respond) => {
    answerFetch(EMAIL_FINDER_URL, respond);
    const lead = await seedLead(product, FROM_FORUM);
    await expect(search(lead, TYPED)).resolves.toMatchObject({ contactSearch: "failed" });

    answerEmail();
    await expect(search(lead)).resolves.toMatchObject({ contact: { email: EMAIL } });
  });

  it.each([
    {
      answer: "a person who opted out",
      costMicros: 0,
      reports: 0,
      respond: () =>
        Response.json(
          { detail: { error: "opted_out" } },
          { status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS },
        ),
    },
    {
      answer: "nobody found",
      costMicros: 0,
      reports: 0,
      respond: () =>
        Response.json({ output: { found: false } }, { headers: { "X-Treg-Cost-Micro": "0" } }),
    },
    {
      answer: "an answer without a result",
      costMicros: 0,
      reports: 0,
      respond: () =>
        Response.json(
          { _treg: { outcome: "miss", tried: [] } },
          { headers: { "X-Treg-Cost-Micro": "0" } },
        ),
    },
    {
      answer: "a free answer in another shape",
      costMicros: 0,
      reports: 1,
      respond: () => new Response("[]", { headers: { "X-Treg-Cost-Micro": "0" } }),
    },
    {
      answer: "an empty result",
      costMicros: 4000,
      reports: 0,
      respond: () =>
        Response.json(
          {},
          { headers: { "X-Treg-Cost-Micro": "4000", "X-Treg-Result-State": "empty" } },
        ),
    },
    {
      answer: "a 404",
      costMicros: 0,
      reports: 0,
      respond: () => Response.json({}, { status: httpStatus.NOT_FOUND }),
    },
    {
      answer: "a charged answer that can't be read",
      costMicros: 5000,
      reports: 1,
      respond: () =>
        Response.json({ output: "robin" }, { headers: { "X-Treg-Cost-Micro": "5000" } }),
    },
  ])(
    "counts $answer as a miss, and asks nobody again",
    async ({ costMicros, reports, respond }) => {
      const requests = answerFetch(EMAIL_FINDER_URL, respond);
      const lead = await seedLead(product, FROM_LINKEDIN);

      await expect(search(lead)).resolves.toMatchObject({ contactSearch: "no_email" });
      await search(lead);

      expect(requests).toHaveLength(1);
      await expect(costs()).resolves.toMatchObject([{ costMicros }]);
      expect(mockReportError).toHaveBeenCalledTimes(reports);
    },
  );
});

describe("what a search by LinkedIn address stores (integration)", () => {
  it("adds only a missing name and the email, and nothing that was typed", async () => {
    answerEmail({ first_name: "Rob", last_name: "Orbital" });
    const details = { ...TYPED, company: "Secret Labs", name: "Robin Secret", position: "Secret" };
    const lead = await seedLead(product, FROM_FORUM);
    const { position, ...clues } = details;
    await edit(lead, { position });

    await expect(search(lead, clues)).resolves.toMatchObject({
      company: "Secret Labs",
      name: "Robin Secret",
      role: "Secret",
    });
    await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject({
      company: null,
      email: EMAIL,
      enrichedAt: null,
      location: null,
      name: "Rob Orbital",
      role: null,
    });
    const shared = [await prisma.person.findMany(), await prisma.signal.findMany()];
    expect(JSON.stringify(shared)).not.toMatch(/secret/i);

    await prisma.person.updateMany({
      data: { contactClues: null, email: null, name: "Robin O." },
      where: { profileUrl: LINKEDIN_URL },
    });
    await search(await seedLead(strangerProduct, { ...FROM_LINKEDIN, person: undefined }));
    await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject({ email: EMAIL, name: "Robin O." });
  });

  it("shows the typed profile to whoever removes the person by their other link", async () => {
    answerEmail({ first_name: undefined, last_name: undefined });
    const lead = await seedLead(product, FROM_X);
    await search(lead, TYPED);
    await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject({ email: EMAIL, name: null });

    await expect(findStoredPerson({ emails: [], links: [X_URL] }, "")).resolves.toMatchObject({
      beside: [LINKEDIN_URL, EMAIL],
      linkedProfiles: [],
      sameNameProfiles: [],
    });
    await expect(
      findStoredPerson({ emails: [], links: [LINKEDIN_URL] }, ""),
    ).resolves.toMatchObject({ beside: [X_URL, EMAIL] });
  });

  it("shows a typed profile's email to that organization alone, until they are taken off", async () => {
    const requests = answerEmail();
    const lead = await seedLead(product, FROM_FORUM);
    const other = await seedLead(strangerProduct, { ...FROM_FORUM, person: undefined });
    await prisma.lead.update({ data: { personId: lead.personId }, where: { id: other.id } });
    const before = await read(other);

    await expect(search(lead, TYPED)).resolves.toMatchObject({ contact: { email: EMAIL } });
    await expect(read(other)).resolves.toEqual(before);

    await expect(detailsIn(await call("DELETE", lead, "/contact-lookup"))).resolves.toMatchObject({
      contact: { edited: { linkedinUrl: null }, email: null, foundFrom: null },
      name: "late_payer_7",
    });
    expect((await storedLead(lead.id)).contactRejected).toEqual([profileHash(LINKEDIN_URL)]);

    await expect(search(lead, TYPED)).resolves.toMatchObject({ contact: { email: EMAIL } });
    expect(requests).toHaveLength(1);
  });

  it.each(
    OWN_OR_TYPED.flatMap((lead) => [
      { ...lead, answer: "an email", output: {} },
      { ...lead, answer: "nothing", output: { email: null } },
    ]),
  )(
    "ends quietly when it finds $answer by $whose address for a lead that is gone",
    async ({ body, output, seed }) => {
      const lead = await seedLead(product, seed);
      routeFetch(EMAIL_FINDER_URL, async () => {
        await prisma.lead.deleteMany();
        await prisma.person.deleteMany();
        return emailAnswer(output);
      });

      await click(lead, body);

      await expect(runJobs()).resolves.toEqual(["acknowledged"]);
      await expect(prisma.lead.count()).resolves.toBe(0);
    },
  );

  it.each(OWN_OR_TYPED)(
    "never searches, stores or shows a person by $whose address who asked to be removed",
    async ({ body, seed }) => {
      const requests = answerEmail();
      const early = await seedLead(product, seed);
      await click(early, body);
      await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
      await runJobs();

      expect(requests).toEqual([]);
      expect((await call("GET", early, "")).status).toBe(httpStatus.NOT_FOUND);
      await expect(personAt(LINKEDIN_URL)).resolves.toBeNull();

      await prisma.removedPerson.deleteMany();
      await prisma.person.deleteMany();
      const late = await seedLead(product, seed);
      routeFetch(EMAIL_FINDER_URL, async () => {
        await removePerson(LINKEDIN_URL);
        return emailAnswer();
      });
      await click(late, body);
      await runJobs();

      expect((await call("GET", late, "")).status).toBe(httpStatus.NOT_FOUND);
      await expect(personAt(LINKEDIN_URL)).resolves.toBeNull();
    },
  );
});
