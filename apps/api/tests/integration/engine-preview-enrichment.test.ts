import { type CampaignProduct, prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import { contactTargetOf } from "../../src/engine/enrichment/contact-clues.js";
import { personKey, profileHash, removePerson } from "../../src/engine/person.js";
import type { NewSignal } from "../../src/engine/sources/adapter.js";
import { env } from "../../src/env.js";
import { sentJobs, env as workerEnv } from "../helpers/cloudflare-workers.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { newSignal, resetEngine } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import { newLead } from "../helpers/people.js";
import {
  PEOPLE_ENRICH_URL as ENRICH_URL,
  LINKEDIN_URL,
  MEMBER_URL,
  REDDIT_URL,
  PEOPLE_SEARCH_URL as SEARCH_URL,
  X_URL,
} from "../helpers/person-lookups.js";
import { answerImage, clearPages } from "../helpers/pinned-pages.js";
import { previewTimes, seedUnpaid } from "../helpers/preview.js";
import { SCRAPE_URL } from "../helpers/reddit-answers.js";

const { mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const PHOTO = "https://media.context.dev/robin.png";
const NINETY_DAYS = 3 * time.THIRTY_DAYS;

const ROBIN = {
  name: "Robin Orbit",
  role: "Operations Director",
  company: "Orbit",
  location: "Lisbon, Portugal",
  email: "robin@orbit.example",
};
const NOBODY = { name: null, role: null, company: null, location: null, email: null };
const FOUND = {
  name: { full: "Robin\u200B Orbit" },
  email: ROBIN.email,
  location: { display: ROBIN.location, city: "Porto" },
  current_role: { title: ROBIN.role, organization: { name: ROBIN.company } },
  bio: "Invented bio",
  avatar_url: PHOTO,
};
const EMPLOYEE = {
  name: ROBIN.name,
  profiles: [X_URL, "https://www.linkedin.com/in/Robin-Orbit/"],
  location: { city: "Lisbon", region: null, country_code: "PT" },
  role: { title: ROBIN.role, company: { name: ROBIN.company, domain: "orbit.example" } },
  is_founder: null,
};
const SEARCHED = {
  name: ROBIN.name,
  role: ROBIN.role,
  company: ROBIN.company,
  location: "Lisbon, Portugal",
  email: null,
};

let product: CampaignProduct;

function candidate(score: number, person: unknown = FOUND) {
  return { status: "candidate", score, person };
}

function matchResponse(match: unknown, credits = 20): Response {
  return Response.json({ match }, { headers: { "X-Credits-Used": String(credits) } });
}

function answerLookup(match: unknown = candidate(80)): Request[] {
  return answerFetch(ENRICH_URL, () => matchResponse(match));
}

function answerSearch(results: unknown[]): Request[] {
  return answerFetch(SEARCH_URL, () =>
    Response.json(
      { results },
      { headers: { "X-Credits-Used": String(results.length === 0 ? 0 : 10) } },
    ),
  );
}

async function seedLead(signal: Partial<NewSignal>, owner = product) {
  const topSignal = await prisma.signal.create({
    data: { ...newSignal(randomUUID(), signal), source: "web" },
  });

  return prisma.lead.create({
    data: {
      organizationId: owner.organizationId,
      campaignId: owner.id,
      productId: owner.id,
      personKey: personKey(topSignal),
      topSignalId: topSignal.id,
      topScore: 80,
      messages: {},
    },
  });
}

async function seedPreview(): Promise<CampaignProduct> {
  return seedUnpaid({
    icp: "Operations leads in small teams",
    previewEndsAt: previewTimes.searching(),
  });
}

async function seedLeadOfAnotherProduct(signal: Partial<NewSignal>) {
  return seedLead(signal, await seedPreview());
}

async function enrichLead(leadId: string, attempt = 1) {
  const id = randomUUID();
  const message = { type: "lead.enrich", leadId };
  await consumeEngineBatch(batchOf(delivery(id, message, attempt)));
  return outcomes.get(id);
}

async function storedLead(id: string) {
  return prisma.lead.findUniqueOrThrow({ where: { id }, include: { person: true } });
}

beforeEach(async () => {
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  installFetchRoutes();
  await resetEngine();
  clearPages();
  answerImage(PHOTO);
  product = await seedPreview();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("looking up the person behind a lead of a preview on D1 (integration)", () => {
  it.each([
    {
      profile: "LinkedIn",
      signal: {
        authorProfileUrl: LINKEDIN_URL,
        authorHeadline: undefined,
        companyDomain: "www.orbit.example",
      },
      body: { social_urls: [LINKEDIN_URL], company: { domain: "orbit.example" } },
      addresses: { linkedinUrl: LINKEDIN_URL, xUrl: X_URL },
    },
    {
      profile: "X",
      signal: {
        authorProfileUrl: X_URL,
        authorName: "Robin Orbit",
        authorHeadline: "Runs orbit.example",
      },
      body: { social_urls: [X_URL], name: { first: "Robin", last: "Orbit" } },
      addresses: { linkedinUrl: LINKEDIN_URL, xUrl: X_URL },
    },
  ])(
    "stores a match of 80 for a lead with a $profile profile",
    async ({ addresses, body, signal }) => {
      const socialUrls = ["not a link", `${LINKEDIN_URL}/`, "https://twitter.com/Robin_Orbit"];
      const requests = answerLookup(candidate(80, { ...FOUND, social_urls: socialUrls }));
      const lead = await seedLead(signal);

      await expect(enrichLead(lead.id)).resolves.toBe("acknowledged");

      expect(requests).toHaveLength(1);
      await expect(requests[0]?.json()).resolves.toEqual(body);
      await expect(storedLead(lead.id)).resolves.toMatchObject({
        personKey: signal.authorProfileUrl,
        status: "new",
        person: {
          ...ROBIN,
          ...addresses,
          profileUrl: signal.authorProfileUrl,
          headline: signal.authorHeadline ?? null,
          avatarUrl: expect.stringMatching(new RegExp(`^${env.CDN_URL}/people/.+\\.jpg$`)),
          enrichedAt: expect.any(Date),
          contactCheckedAt: expect.any(Date),
        },
      });
      await expect(prisma.providerUsage.findMany()).resolves.toMatchObject([
        {
          provider: "context_dev",
          operation: "preview:people.enrich",
          productId: product.id,
          leadId: lead.id,
          units: 20,
          costMicros: 40_000,
        },
      ]);
      expect(sentJobs).toEqual([]);
    },
  );

  it("asks about a person again only after 90 days, and keeps what the new answer leaves out", async () => {
    await repositories.person.upsert(LINKEDIN_URL, {
      ...ROBIN,
      enrichedAt: new Date(Date.now() - NINETY_DAYS + time.ONE_MINUTE),
    });
    const requests = answerLookup(
      candidate(100, {
        name: { full: "x".repeat(301) },
        social_urls: [LINKEDIN_URL],
        email: "robin at orbit",
        location: { city: "Porto", region: null, country: "Portugal" },
      }),
    );
    const first = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    const second = await seedLeadOfAnotherProduct({ authorProfileUrl: LINKEDIN_URL });

    await enrichLead(first.id);

    expect(requests).toEqual([]);
    await expect(storedLead(first.id)).resolves.toMatchObject({ person: ROBIN });

    await prisma.person.updateMany({ data: { enrichedAt: new Date(Date.now() - NINETY_DAYS) } });
    await enrichLead(second.id);

    expect(requests).toHaveLength(1);
    await expect(storedLead(second.id)).resolves.toMatchObject({
      person: { ...ROBIN, name: "x".repeat(300), location: "Porto, Portugal" },
    });
    expect(sentJobs).toEqual([]);
  });

  it("asks about someone on X of whom a paying organization stored only the post", async () => {
    await repositories.person.upsert(X_URL, { ...NOBODY, enrichedAt: new Date() });
    const requests = answerLookup(candidate(80, { ...FOUND, social_urls: [X_URL] }));
    const lead = await seedLead({ authorName: ROBIN.name, authorProfileUrl: X_URL });

    await enrichLead(lead.id);

    expect(requests).toHaveLength(1);
    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: ROBIN });
  });

  it("asks about someone on LinkedIn of whom a paying organization learned nothing", async () => {
    await repositories.person.upsert(LINKEDIN_URL, { ...NOBODY, enrichedAt: new Date() });
    const requests = answerLookup();
    const first = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    const second = await seedLeadOfAnotherProduct({ authorProfileUrl: LINKEDIN_URL });

    await enrichLead(first.id);
    await enrichLead(second.id);

    expect(requests).toHaveLength(1);
    await expect(storedLead(second.id)).resolves.toMatchObject({ person: ROBIN });
  });

  it("takes no namesake for someone on X when nothing else about them fits", async () => {
    answerLookup(candidate(89));
    const lead = await seedLead({ authorName: ROBIN.name, authorProfileUrl: X_URL });

    await enrichLead(lead.id);

    await expect(storedLead(lead.id)).resolves.toMatchObject({
      person: { email: null, role: null },
    });
  });

  it("leaves the search for contact details open, also where an old one found nothing", async () => {
    await repositories.person.upsert(LINKEDIN_URL, {
      ...NOBODY,
      contactCheckedAt: new Date(Date.now() - NINETY_DAYS),
      contactClues: "an-old-search",
      contactMatched: false,
      enrichedAt: null,
    });
    const requests = answerLookup({ status: "not_found", score: null, person: null });
    const leads = [
      await seedLead({ authorProfileUrl: LINKEDIN_URL }),
      await seedLead({ authorName: ROBIN.name, authorProfileUrl: X_URL }),
    ];

    for (const { id } of leads) {
      await enrichLead(id);
      const { person } = await storedLead(id);
      expect(person).toMatchObject({ contactClues: null, contactMatched: null });
      expect(person?.contactCheckedAt?.getTime()).toBeGreaterThan(Date.now() - time.ONE_MINUTE);
    }

    expect(requests).toHaveLength(2);
  });

  it.each([
    { answered: "https://linkedin.com/in/robin-orbit-2", sent: LINKEDIN_URL },
    { answered: "https://x.com/another_robin", sent: X_URL },
  ])("takes nobody whose profile is not $sent, but $answered", async ({ answered, sent }) => {
    const job = { title: "Chef", organization: { name: "Nova" } };
    answerLookup(candidate(95, { ...FOUND, current_role: job, social_urls: [answered] }));
    const lead = await seedLead({
      authorName: ROBIN.name,
      authorProfileUrl: sent,
      companyName: "Orbit",
    });

    await enrichLead(lead.id);

    const { person } = await storedLead(lead.id);
    expect(person).toMatchObject({ email: null, profileUrl: sent, role: null });
    expect([person?.linkedinUrl, person?.xUrl]).not.toContain(answered);
  });

  it("asks nobody about someone on X who gives only a handle or one name", async () => {
    const requests = answerLookup();
    const lead = await seedLead({ authorName: "Robin", authorProfileUrl: X_URL });

    await enrichLead(lead.id);

    expect(requests).toEqual([]);
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      person: { name: "Robin", contactCheckedAt: null },
    });
  });

  it.each([LINKEDIN_URL, X_URL])(
    "pays for no second search about %s within 90 days, whatever else is out of date",
    async (profileUrl) => {
      await repositories.person.upsert(profileUrl, {
        ...ROBIN,
        contactCheckedAt: new Date(Date.now() - NINETY_DAYS + time.ONE_MINUTE),
        enrichedAt: null,
      });
      const requests = answerLookup();
      const lead = await seedLead({ authorProfileUrl: profileUrl });

      await enrichLead(lead.id);

      expect(requests).toEqual([]);
      await expect(storedLead(lead.id)).resolves.toMatchObject({ person: ROBIN });
    },
  );

  it.each([
    { answer: "their details", details: ROBIN, match: candidate(95) },
    {
      answer: "nobody",
      details: NOBODY,
      match: { status: "not_found", score: null, person: null },
    },
  ])(
    "asks once about someone of whom only the email was searched, gets $answer and keeps that search",
    async ({ details, match }) => {
      const asked = newLead({ person: null, personKey: LINKEDIN_URL, topSignal: null });
      const emailSearch = {
        contactCheckedAt: new Date(Date.now() - time.ONE_DAY),
        contactClues: contactTargetOf(asked, undefined)?.hash ?? null,
        contactMatched: false,
      };
      await repositories.person.upsert(LINKEDIN_URL, {
        ...NOBODY,
        ...emailSearch,
        enrichedAt: null,
      });
      const requests = answerLookup(match);
      const first = await seedLead({ authorProfileUrl: LINKEDIN_URL });
      const second = await seedLeadOfAnotherProduct({ authorProfileUrl: LINKEDIN_URL });

      await enrichLead(first.id);
      await enrichLead(second.id);

      expect(requests).toHaveLength(1);
      await expect(storedLead(second.id)).resolves.toMatchObject({
        person: { ...details, ...emailSearch },
      });
    },
  );

  it.each([
    [{ city: "Porto", region: null, country: "PT" }, "Porto, Portugal"],
    [{ city: "Porto", region: "Norte", country: "Portugal" }, "Porto, Norte, Portugal"],
    [{ display: "Porto, PT", city: "Porto", country: "PT" }, "Porto, Portugal"],
  ])("stores the place %j as %j", async (location, expected) => {
    answerLookup(candidate(100, { ...FOUND, location }));
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });

    await enrichLead(lead.id);

    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: { location: expected } });
  });

  it("pays once for two leads of one person at the same moment", async () => {
    const send = vi.spyOn(workerEnv.JOBS, "send");
    const first = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    const second = await seedLeadOfAnotherProduct({ authorProfileUrl: LINKEDIN_URL });
    let lookups = 0;
    routeFetch(ENRICH_URL, async () => {
      lookups += 1;
      await enrichLead(second.id);
      return matchResponse(candidate(80));
    });

    await enrichLead(first.id);

    const waiting = { type: "lead.enrich", leadId: second.id };
    expect(send).toHaveBeenCalledWith(waiting, { delaySeconds: 60 });
    expect(sentJobs).toEqual([waiting]);

    await enrichLead(second.id);

    expect(lookups).toBe(1);
    expect(sentJobs).toEqual([waiting]);
    await expect(storedLead(second.id)).resolves.toMatchObject({ person: ROBIN });
  });

  it("uses the answer another lead got just before this one could ask", async () => {
    const requests = answerLookup();
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    await repositories.person.upsert(LINKEDIN_URL, { ...ROBIN, enrichedAt: new Date() });
    vi.spyOn(repositories.person, "findByProfileUrl").mockResolvedValueOnce(null);

    await enrichLead(lead.id);

    expect(requests).toEqual([]);
    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: ROBIN });
  });

  it.each([
    {
      answer: "a match of 79",
      match: candidate(79),
      signal: { authorName: "robin.o", companyName: "Orbit Labs" },
      known: { name: "robin.o", company: "Orbit Labs" },
    },
    {
      answer: "nobody",
      match: { status: "not_found", score: null, person: null },
      signal: {},
      known: { name: null, company: null },
    },
  ])("stores nothing the vendor said after $answer, for 90 days", async (miss) => {
    const requests = answerLookup(miss.match);
    const signal = { ...miss.signal, authorProfileUrl: LINKEDIN_URL };
    const first = await seedLead(signal);
    const second = await seedLeadOfAnotherProduct(signal);

    await enrichLead(first.id);
    await enrichLead(second.id);

    expect(requests).toHaveLength(1);
    const people = await prisma.person.findMany();
    expect(people).toMatchObject([
      {
        ...miss.known,
        role: null,
        location: null,
        email: null,
        enrichedAt: expect.any(Date),
        contactCheckedAt: expect.any(Date),
      },
    ]);
    await expect(storedLead(second.id)).resolves.toMatchObject({ personId: people[0]?.id });
    expect(sentJobs).toEqual([]);
  });

  it("keeps what another lead stored about the person while the vendor answers", async () => {
    const lead = await seedLead({
      authorProfileUrl: LINKEDIN_URL,
      authorName: "robin.o",
      companyName: "Orbit Labs",
    });
    routeFetch(ENRICH_URL, async () => {
      await repositories.person.createIfMissing(LINKEDIN_URL, { ...SEARCHED, enrichedAt: null });
      return matchResponse({ status: "not_found", score: null, person: null });
    });

    await enrichLead(lead.id);

    await expect(storedLead(lead.id)).resolves.toMatchObject({
      person: { ...SEARCHED, enrichedAt: expect.any(Date) },
    });
  });

  it("keeps an email that a contact search stores while the answer without one is saved", async () => {
    await repositories.person.upsert(LINKEDIN_URL, { ...NOBODY, enrichedAt: null });
    const organization = { name: ROBIN.company, domain: "orbit.example" };
    answerLookup(
      candidate(95, { ...FOUND, current_role: { title: ROBIN.role, organization }, email: null }),
    );
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    vi.spyOn(repositories.company, "findOrCreate").mockImplementationOnce(async (company) => {
      await prisma.person.updateMany({ data: { email: ROBIN.email } });
      return repositories.company.findOrCreate(company);
    });

    await enrichLead(lead.id);

    await expect(storedLead(lead.id)).resolves.toMatchObject({
      person: { email: ROBIN.email, role: ROBIN.role },
    });
  });

  it.each([
    { author: "a page elsewhere", signal: { authorProfileUrl: "https://robin.example/me" } },
    { author: "a handle", signal: { authorHandle: "robin" } },
    { author: "a company page without a domain", signal: {}, page: true },
    { author: "nothing", signal: { companyDomain: null } },
  ])("looks nobody up for a lead with $author", async ({ page, signal }) => {
    const requests = [answerLookup(), answerSearch([EMPLOYEE])];
    const lead = await seedLead({
      companyDomain: page ? null : "orbit.example",
      authorProfileUrl: page ? "https://linkedin.com/company/orbit" : null,
      ...signal,
    });

    await enrichLead(lead.id);

    expect(requests).toEqual([[], []]);
    await expect(prisma.person.count()).resolves.toBe(0);
    expect(sentJobs).toEqual([]);
  });

  it("does nothing for a lead that is gone or no longer new", async () => {
    const requests = answerLookup();
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "ready" } });

    await expect(enrichLead(lead.id)).resolves.toBe("acknowledged");
    await expect(enrichLead("gone")).resolves.toBe("acknowledged");

    expect(requests).toEqual([]);
    expect(sentJobs).toEqual([]);
    await expect(prisma.person.count()).resolves.toBe(0);
  });
});

describe("finding a person at a lead's company on D1 (integration)", () => {
  const PAGE_URL = "https://linkedin.com/company/orbit";
  const other = (slug: string, title: string) => ({
    ...EMPLOYEE,
    name: slug,
    profiles: [`https://linkedin.com/in/${slug}`],
    role: { title, company: null },
  });

  it.each([
    { named: "domain", signal: {}, key: "company:orbit.example" },
    { named: "LinkedIn page", signal: { authorProfileUrl: PAGE_URL }, key: PAGE_URL },
  ])("takes the best-fitting person of a company known by its $named", async ({ key, signal }) => {
    const searches = answerSearch([
      { ...EMPLOYEE, profiles: ["https://robin.example", "not a link"] },
      other("opted-out", "Operations leads"),
      { ...other("founder", "Founder"), is_founder: true, location: null },
      EMPLOYEE,
    ]);
    const lookups = answerLookup({ status: "not_found", score: null, person: null });
    await repositories.removedPerson.add(profileHash("https://linkedin.com/in/opted-out"));
    const lead = await seedLead({ companyDomain: "orbit.example", ...signal });

    await enrichLead(lead.id);

    expect(searches).toHaveLength(1);
    await expect(searches[0]?.json()).resolves.toEqual({
      type: "explicit",
      company_domains: ["orbit.example"],
      seniorities: ["executive", "director"],
    });
    expect(lookups).toHaveLength(1);
    await expect(lookups[0]?.json()).resolves.toEqual({
      social_urls: [LINKEDIN_URL],
      name: { first: "Robin", last: "Orbit" },
      company: { domain: "orbit.example" },
    });
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      personKey: key,
      person: { ...SEARCHED, profileUrl: LINKEDIN_URL, enrichedAt: expect.any(Date) },
    });
    await expect(
      prisma.providerUsage.findFirst({ where: { operation: "preview:people.search" } }),
    ).resolves.toMatchObject({ units: 10, costMicros: 20_000, productId: product.id });
    expect(sentJobs).toEqual([]);
  });

  it.each([
    [{ city: "Toronto", region: "Ontario", country_code: "CA" }, "Toronto, Ontario, Canada"],
    [{ city: "Munich", region: "Bavaria", country_code: " de " }, "Munich, Bavaria, Germany"],
    [{ city: "Tbilisi", region: null, country_code: "GE" }, "Tbilisi, Georgia"],
    [{ city: "Springfield", region: null, country_code: "XX" }, "Springfield, XX"],
    [{ city: "San Francisco", region: "CA", country_code: null }, "San Francisco, CA"],
    [{ city: null, region: null, country_code: null }, null],
  ])("writes the country of %j by its name", async (location, expected) => {
    answerSearch([{ ...EMPLOYEE, location }]);
    answerLookup({ status: "not_found", score: null, person: null });
    const lead = await seedLead({ companyDomain: "orbit.example" });

    await enrichLead(lead.id);

    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: { location: expected } });
  });

  it("keeps a person it already knows as they are", async () => {
    answerSearch([{ ...EMPLOYEE, name: "Someone Else", profiles: [X_URL] }]);
    const lookups = answerLookup();
    const now = new Date();
    await repositories.person.upsert(X_URL, { ...ROBIN, contactCheckedAt: now, enrichedAt: now });
    const lead = await seedLead({ companyDomain: "orbit.example" });

    await enrichLead(lead.id);

    expect(lookups).toEqual([]);
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      person: { ...ROBIN, profileUrl: X_URL },
    });
  });

  it("moves on without a person when it finds none", async () => {
    answerSearch([]);
    const lookups = answerLookup();
    const lead = await seedLead({ companyDomain: "orbit.example" });

    await enrichLead(lead.id);

    expect(lookups).toEqual([]);
    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: null });
    expect(sentJobs).toEqual([]);
  });

  it("stores and looks up nobody for a product deleted meanwhile", async () => {
    const lookups = answerLookup();
    const lead = await seedLead({ companyDomain: "orbit.example" });
    routeFetch(SEARCH_URL, async () => {
      await prisma.product.delete({ where: { id: product.id } });
      return Response.json({ results: [EMPLOYEE] });
    });

    await expect(enrichLead(lead.id)).resolves.toBe("acknowledged");

    expect(lookups).toEqual([]);
    await expect(prisma.person.count()).resolves.toBe(0);
  });
});

describe("enriching a lead when something fails on D1 (integration)", () => {
  it("tries again once after an outage, then moves on with the person the search found", async () => {
    const searches = answerSearch([EMPLOYEE]);
    const lookups = answerFetch(
      ENRICH_URL,
      () =>
        new Response(null, {
          status: httpStatus.SERVICE_UNAVAILABLE,
          headers: { "Retry-After": "90" },
        }),
    );
    const lead = await seedLead({ companyDomain: "orbit.example" });

    await expect(enrichLead(lead.id)).resolves.toEqual({ retryAfterSeconds: 90 });

    expect(sentJobs).toEqual([]);

    await expect(enrichLead(lead.id, 2)).resolves.toBe("acknowledged");

    expect(sentJobs).toEqual([]);
    expect(searches).toHaveLength(1);
    expect(lookups).toHaveLength(2);
    expect(mockReportError).toHaveBeenCalledTimes(2);
    expect(mockReportError).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "VendorError", status: httpStatus.SERVICE_UNAVAILABLE }),
      { extra: { leadId: lead.id, phase: "lead_enrich" } },
    );
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      person: { ...SEARCHED, enrichedAt: null },
    });

    answerLookup();
    const later = await seedLeadOfAnotherProduct({ authorProfileUrl: LINKEDIN_URL });
    await enrichLead(later.id);

    await expect(storedLead(later.id)).resolves.toMatchObject({ person: ROBIN });
  });

  it.each([
    {
      failure: "a 402",
      answer: () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }),
    },
    { failure: "an unusable answer", answer: () => Response.json({ match: "Robin Orbit" }) },
  ])("reports $failure and moves on at once", async ({ answer }) => {
    answerFetch(ENRICH_URL, answer);
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });

    await expect(enrichLead(lead.id)).resolves.toBe("acknowledged");

    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "VendorError", retryable: false }),
      expect.anything(),
    );
    await expect(prisma.person.count()).resolves.toBe(0);
    expect(sentJobs).toEqual([]);
  });

  it.each([
    {
      stored: "found today and never looked up",
      enrichedDaysAgo: null,
      foundDaysAgo: 0,
      used: true,
    },
    { stored: "looked up 90 days ago", enrichedDaysAgo: 90, foundDaysAgo: 200, used: false },
    {
      stored: "found 90 days ago and never looked up",
      enrichedDaysAgo: null,
      foundDaysAgo: 90,
      used: false,
    },
  ])(
    "after a failed lookup, uses a person $stored: $used",
    async ({ enrichedDaysAgo, foundDaysAgo, used }) => {
      const daysAgo = (days: number) => new Date(Date.now() - days * time.ONE_DAY);
      await prisma.person.create({
        data: {
          ...SEARCHED,
          profileUrl: LINKEDIN_URL,
          enrichedAt: enrichedDaysAgo === null ? null : daysAgo(enrichedDaysAgo),
          createdAt: daysAgo(foundDaysAgo),
        },
      });
      answerFetch(ENRICH_URL, () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }));
      answerSearch([EMPLOYEE]);
      const byProfile = await seedLead({ authorProfileUrl: LINKEDIN_URL });
      const byCompany = await seedLead({ companyDomain: "orbit.example" });

      for (const { id } of [byProfile, byCompany]) {
        await expect(enrichLead(id)).resolves.toBe("acknowledged");

        const { person } = await storedLead(id);
        expect(person?.name).toBe(used ? SEARCHED.name : undefined);
      }

      expect(sentJobs).toEqual([]);
    },
  );

  it("moves on without a key and warns once a day", async () => {
    env.CONTEXT_DEV_API_KEY = undefined;
    const requests = [answerLookup(), answerSearch([EMPLOYEE])];
    const byProfile = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    const byCompany = await seedLead({ companyDomain: "orbit.example" });

    await enrichLead(byProfile.id);
    await enrichLead(byCompany.id);

    expect(requests).toEqual([[], []]);
    expect(sentJobs).toEqual([]);
    expect(mockReportError).not.toHaveBeenCalled();
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { missing: ["CONTEXT_DEV_API_KEY"] },
    });
    await expect(prisma.person.count()).resolves.toBe(0);
  });

  it("retries after a database error, and the retry can look the person up", async () => {
    answerLookup();
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    vi.spyOn(repositories.person, "upsert").mockRejectedValueOnce(
      new Error("database unavailable"),
    );

    await expect(enrichLead(lead.id)).resolves.toEqual({ retryAfterSeconds: 30 });
    expect(sentJobs).toEqual([]);

    await expect(enrichLead(lead.id, 2)).resolves.toBe("acknowledged");

    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: ROBIN });
    expect(sentJobs).toEqual([]);
  });
});

describe("a Reddit user the database could not store on D1 (integration)", () => {
  it("is not paid for a second time by the retry", async () => {
    const requests = answerFetch(SCRAPE_URL, () =>
      Response.json(
        { parsed: { success: true, data: { user: { avatar_url: PHOTO } } } },
        { headers: { "X-Credits-Used": "1" } },
      ),
    );
    const lead = await seedLead({ authorProfileUrl: REDDIT_URL });
    vi.spyOn(repositories.person, "upsert").mockRejectedValueOnce(new Error("D1 is down"));

    await expect(enrichLead(lead.id)).resolves.toEqual({ retryAfterSeconds: 30 });
    await expect(enrichLead(lead.id, 2)).resolves.toBe("acknowledged");

    expect(requests).toHaveLength(1);
    await expect(storedLead(lead.id)).resolves.toMatchObject({ person: { enrichedAt: null } });
  });
});

describe("enriching the lead of a removed person on D1 (integration)", () => {
  async function expectNothingLeft(): Promise<void> {
    await expect(
      prisma.lead.count({ where: { organizationId: product.organizationId } }),
    ).resolves.toBe(0);
    await expect(prisma.person.count()).resolves.toBe(0);
    expect(sentJobs).toEqual([]);
  }

  it.each([
    { known: "the profile in its key", signal: { authorProfileUrl: LINKEDIN_URL } },
    { known: "a linked person", signal: { companyDomain: "orbit.example" }, linked: true },
  ])("looks up nobody and deletes the lead, known by $known", async ({ linked, signal }) => {
    const requests = [answerLookup(), answerSearch([EMPLOYEE])];
    const lead = await seedLead(signal);

    if (linked) {
      const { id } = await repositories.person.upsert(LINKEDIN_URL, { ...ROBIN, enrichedAt: null });
      await prisma.lead.update({ where: { id: lead.id }, data: { personId: id } });
    }

    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));

    await enrichLead(lead.id);

    expect(requests).toEqual([[], []]);
    await expectNothingLeft();
  });

  it.each([
    { result: "a match", answer: () => matchResponse(candidate(80)) },
    {
      result: "a refusal",
      answer: () => new Response(null, { status: httpStatus.PAYMENT_REQUIRED }),
    },
  ])("leaves nothing of a person removed while the vendor answers $result", async ({ answer }) => {
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    routeFetch(ENRICH_URL, async () => {
      await removePerson(LINKEDIN_URL);
      return answer();
    });

    await expect(enrichLead(lead.id)).resolves.toBe("acknowledged");

    await expectNothingLeft();
  });

  it("leaves nothing of a person whose other link, named by the vendor, was removed", async () => {
    const socialUrls = ["not a link", "https://www.linkedin.com/in/Robin-Orbit/"];
    answerLookup(candidate(80, { ...FOUND, social_urls: socialUrls }));
    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
    const lead = await seedLead({ authorProfileUrl: MEMBER_URL });

    await expect(enrichLead(lead.id)).resolves.toBe("acknowledged");

    await expectNothingLeft();
    const hash = profileHash(MEMBER_URL);
    await expect(repositories.removedPerson.findExisting([hash])).resolves.toEqual(new Set([hash]));
  });

  it("leaves nothing of a person removed while linking them fails", async () => {
    answerLookup();
    const lead = await seedLead({ authorProfileUrl: LINKEDIN_URL });
    vi.spyOn(repositories.lead, "updateIfContactUnchanged").mockImplementationOnce(async () => {
      await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
      throw new Error("database unavailable");
    });

    await expect(enrichLead(lead.id)).resolves.toEqual({ retryAfterSeconds: 30 });

    await expectNothingLeft();
  });
});
