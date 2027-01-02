import { type Company, type LeadStatus, prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineConstants } from "../../src/engine/constants.js";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import { env } from "../../src/env.js";
import { leadService } from "../../src/services/index.js";
import { storageService } from "../../src/services/storage.service.js";
import { changeProduct } from "../helpers/campaign-product.js";
import { failNextSend, sentJobs } from "../helpers/cloudflare-workers.js";
import { captureConsoleLines, loggedLines } from "../helpers/console-lines.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { seedLead } from "../helpers/engine-leads.js";
import { resetEngine, seedSubscriber, type Subscriber } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import { answerImage, answerPage, clearPages } from "../helpers/pinned-pages.js";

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
  lookup: async (hostname: string) => [
    { address: hostname === "private.example" ? "10.0.0.8" : "93.184.216.34", family: 4 },
  ],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const BRAND_URL = "https://api.context.dev/v1/brand";
const { monthlyMaxMicros, operation, refreshMs, requestLifetimeMs } = engineConstants.companyBrand;
const PRICE = 20_000;
const LOGO = "https://media.brand.dev/orbit.png";
const ICON_SVG = "https://media.brand.dev/orbit.svg";

const ORBIT = {
  address: { city: "Lisbon", country: "Portugal", country_code: "PT", region: null },
  description: "Invented tools for small teams",
  domain: "orbit.example",
  employees: { count: 23, max: 50, min: 11 },
  favicon: null,
  icon: { dark: null, light: picture(LOGO) },
  industries: [{ industry: "Software", subindustry: "Invoicing" }],
  logo: null,
  logos: [],
  name: "Orbit",
  socials: {
    linkedin: "https://www.linkedin.com/company/orbit",
    x: "https://x.com/orbit",
  },
};
const ORBIT_FACTS = {
  country: "PT",
  description: "Invented tools for small teams",
  industry: "Software",
  linkedinUrl: "https://linkedin.com/company/orbit",
  location: "Lisbon, Portugal",
  size: "11-50",
  xUrl: "https://x.com/orbit",
};
const UNTOUCHED = { brandCheckedAt: null, brandRequestedAt: null, description: null };

let product: Subscriber;

function picture(url: string) {
  return { height: 128, url, width: 128 };
}

function answerBrand(brand: object = {}, partial = false): Request[] {
  return answerFetch(BRAND_URL, () =>
    Response.json(
      { brand: { ...ORBIT, ...brand }, partial },
      { headers: { "X-Credits-Used": "10" } },
    ),
  );
}

function answerFailure(code: string, status: number, credits = "0"): Request[] {
  return answerFetch(BRAND_URL, () =>
    Response.json({ error_code: code }, { status, headers: { "X-Credits-Used": credits } }),
  );
}

async function seedCompany(facts: Partial<Company> = {}): Promise<Company> {
  return prisma.company.create({ data: { domain: "orbit.example", name: "Orbit", ...facts } });
}

async function seedColleague({ id }: Company, owner = product, status: LeadStatus = "contacted") {
  return seedLead(owner, { lead: { status }, person: { company: "Orbit", companyId: id } });
}

async function seedOwnerOf({ id, name }: Company) {
  return seedLead(product, {
    lead: { status: "contacted" },
    person: { company: name, companyId: id },
  });
}

function viewerOf({ id: leadId, organizationId }: { id: string; organizationId: string }) {
  return { leadId, organizationId, userId: randomUUID() };
}

async function open({ id, organizationId }: { id: string; organizationId: string }) {
  return leadService.open(viewerOf({ id, organizationId }), { retry: false });
}

async function runJobs(attempt = 1) {
  const jobs = sentJobs.splice(0).map((job) => delivery(randomUUID(), job, attempt));
  await consumeEngineBatch(batchOf(...jobs));

  return jobs.map(({ id }) => outcomes.get(id));
}

async function openAndLookUp(lead: { id: string; organizationId: string }) {
  await open(lead);
  return runJobs();
}

async function stored({ id }: Company): Promise<Company> {
  return prisma.company.findUniqueOrThrow({ where: { id } });
}

async function costs() {
  return prisma.providerUsage.findMany({
    where: { operation },
    select: { costMicros: true, leadId: true, units: true },
  });
}

beforeEach(async () => {
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  installFetchRoutes();
  clearPages();
  await resetEngine();
  await prisma.company.deleteMany();
  product = await seedSubscriber("company-brand");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

describe("looking up the company of an opened lead on D1 (integration)", () => {
  it("stores what its website says once, for every lead and organization", async () => {
    const lookups = answerBrand();
    answerImage(LOGO, "image/png");
    const company = await seedCompany();
    const first = await seedColleague(company);
    const colleague = await seedColleague(company);
    const elsewhere = await seedColleague(company, await seedSubscriber("company-reader"));

    await expect(open(first)).resolves.toMatchObject({
      companyDetails: { logoUrl: null, name: "Orbit", website: "https://orbit.example/" },
      companyLookup: "searching",
    });
    expect(sentJobs).toEqual([{ type: "company.brand", companyId: company.id, leadId: first.id }]);
    await expect(runJobs()).resolves.toEqual(["acknowledged"]);

    const { logoUrl, ...facts } = await stored(company);
    expect(facts).toMatchObject({
      ...ORBIT_FACTS,
      brandCheckedAt: expect.any(Date),
      brandRequestedAt: null,
    });
    expect(logoUrl).toMatch(`${env.CDN_URL}/companies/${company.id}/`);

    for (const lead of [first, colleague, elsewhere]) {
      await expect(open(lead)).resolves.toMatchObject({
        companyDetails: { logoUrl, xUrl: "https://x.com/orbit" },
        companyLookup: null,
      });
    }

    expect(sentJobs).toEqual([]);
    expect(lookups).toHaveLength(1);
    await expect(lookups[0]?.json()).resolves.toEqual({
      type: "by_domain",
      domain: "orbit.example",
      timeoutOpts: { milliseconds: time.ONE_MINUTE, behavior: "return-partial" },
    });
    await expect(costs()).resolves.toEqual([{ costMicros: PRICE, leadId: first.id, units: 10 }]);
  });

  it("has a ready lead judged again whose post hires for the page that it finds", async () => {
    await changeProduct(product.id, { exclusions: ["Orbit"] });
    answerBrand();
    const colleague = await seedColleague(await seedCompany());
    const { id } = await seedLead(product, {
      lead: { status: "ready" },
      signal: { kind: "hiring", parentUrl: ORBIT_FACTS.linkedinUrl, source: "linkedin" },
    });

    await openAndLookUp(colleague);
    expect(sentJobs).toEqual([{ type: "lead.recheck", leadId: id, news: ["Orbit"] }]);
    await runJobs();

    await expect(prisma.lead.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject({
      status: "hidden",
    });
  });

  it("pays once for two rows of one website, and shows its brand for both", async () => {
    const lookups = answerBrand();
    answerImage(LOGO, "image/png");
    const first = await seedCompany();
    const second = await seedCompany({ linkedinUrl: "https://linkedin.com/company/orbit-pt" });

    await openAndLookUp(await seedColleague(first));
    await openAndLookUp(await seedColleague(second));

    const { brandCheckedAt, linkedinUrl, logoUrl, ...brand } = await stored(first);
    expect(logoUrl).not.toBeNull();
    expect(linkedinUrl).toBe(ORBIT_FACTS.linkedinUrl);
    await expect(stored(second)).resolves.toMatchObject({
      brandCheckedAt,
      description: brand.description,
      linkedinUrl: "https://linkedin.com/company/orbit-pt",
      logoUrl,
      xUrl: brand.xUrl,
    });
    expect(lookups).toHaveLength(1);
  });

  it("pays once for two rows of one website that are looked up at the same moment", async () => {
    const lookups = answerBrand();
    const leads = [
      await seedColleague(await seedCompany()),
      await seedColleague(await seedCompany({ logoUrl: "https://cdn.example/1.png" })),
    ];

    await Promise.all(leads.map(open));
    await Promise.all(
      sentJobs
        .splice(0)
        .map(async (job) => consumeEngineBatch(batchOf(delivery(randomUUID(), job)))),
    );
    expect(lookups).toHaveLength(1);

    for (const lead of leads) {
      await openAndLookUp(lead);
    }

    const described = { description: ORBIT_FACTS.description };
    await expect(prisma.company.findMany()).resolves.toMatchObject([described, described]);
    expect(lookups).toHaveLength(1);
  });

  it.each([["Orbit", "Tern"] as const, ["Tern", "Orbit"] as const])(
    "gives the brand of a website to the company it names, when the lead at %s is opened before the one at %s",
    async (...names) => {
      const lookups = answerBrand();
      const leads = [];

      for (const name of names) {
        const lead = await seedOwnerOf(await seedCompany({ name }));
        leads.push(lead);
        await openAndLookUp(lead);
      }

      await expect(prisma.company.findMany({ orderBy: { name: "asc" } })).resolves.toMatchObject([
        { description: ORBIT_FACTS.description, name: "Orbit" },
        { description: null, logoUrl: null, name: "Tern" },
      ]);
      expect(lookups).toHaveLength(2);

      for (const lead of leads) {
        await expect(open(lead)).resolves.toMatchObject({ companyLookup: null });
      }

      expect(sentJobs).toEqual([]);
    },
  );

  it.each([
    { checked: null, name: "Tern", what: "the row that has it" },
    { checked: "Orbit", name: null, what: "the one that asks" },
  ])("takes no brand over when $what has no name", async ({ checked, name }) => {
    const description = "Invented boats";
    const lookups = answerBrand({ description, name: "Tern" });
    await seedCompany({
      brandCheckedAt: new Date(),
      description: ORBIT_FACTS.description,
      logoUrl: "https://cdn.example/1.png",
      name: checked,
    });
    const company = await seedCompany({ name });

    await openAndLookUp(await seedOwnerOf(company));

    await expect(stored(company)).resolves.toMatchObject({ description, logoUrl: null });
    expect(lookups).toHaveLength(1);
  });

  it.each<LeadStatus>(["ready", "contacted", "replied", "meeting", "won"])(
    "asks for a lead that is %s",
    async (status) => {
      await open(await seedColleague(await seedCompany(), product, status));

      expect(sentJobs).toContainEqual(expect.objectContaining({ type: "company.brand" }));
    },
  );

  it.each<LeadStatus>(["new", "hidden", "rejected"])(
    "does not ask for a lead that is %s",
    async (status) => {
      const company = await seedCompany();

      await open(await seedColleague(company, product, status));

      expect(sentJobs).toEqual([]);
      await expect(stored(company)).resolves.toMatchObject(UNTOUCHED);
    },
  );

  it("does not ask without a website, by the name alone", async () => {
    const lookups = answerBrand();
    const byPage = await seedCompany({ domain: null, linkedinUrl: ORBIT_FACTS.linkedinUrl });
    const byName = await seedLead(product, {
      lead: { status: "contacted" },
      person: { company: "Orbit" },
    });

    await openAndLookUp(await seedColleague(byPage));
    await openAndLookUp(byName);

    expect(lookups).toEqual([]);
  });

  it("asks once when two members open leads of the company at the same time", async () => {
    const lookups = answerBrand();
    const company = await seedCompany();
    const leads = await Promise.all([seedColleague(company), seedColleague(company)]);

    await Promise.all([...leads, ...leads].map(open));
    expect(sentJobs).toHaveLength(1);

    const [job] = sentJobs;
    sentJobs.push(...(job === undefined ? [] : [job, job]));
    await expect(runJobs()).resolves.toEqual(["acknowledged", "acknowledged", "acknowledged"]);

    expect(lookups).toHaveLength(1);
    await expect(costs()).resolves.toHaveLength(1);
  });

  it("fills in only what is empty of the facts that targeting reads", async () => {
    answerBrand();
    const known = {
      country: "ES",
      industry: "Finance",
      linkedinUrl: "https://linkedin.com/company/orbit-labs",
      location: "Madrid",
      logoUrl: "https://cdn.example/companies/1/2.png",
      size: "7",
    };
    const company = await seedCompany({ ...known, description: "An older text" });

    await openAndLookUp(await seedColleague(company));

    await expect(stored(company)).resolves.toMatchObject({
      ...known,
      description: ORBIT_FACTS.description,
      xUrl: ORBIT_FACTS.xUrl,
    });
  });

  it("takes an answer that is not complete, and keeps what was known", async () => {
    const lookups = answerFetch(BRAND_URL, () =>
      Response.json(
        { brand: { domain: "orbit.example", employees: "many", name: "Orbit" }, partial: true },
        { headers: { "X-Credits-Used": "10" } },
      ),
    );
    const company = await seedCompany({ description: "An older text" });
    const lead = await seedColleague(company);

    await openAndLookUp(lead);
    await openAndLookUp(lead);

    expect(lookups).toHaveLength(1);
    await expect(stored(company)).resolves.toMatchObject({
      brandCheckedAt: expect.any(Date),
      description: "An older text",
      size: null,
    });
  });

  it("remembers for 90 days that nothing is known about a website, at no cost", async () => {
    const lookups = answerFailure("NOT_FOUND", httpStatus.BAD_REQUEST);
    const company = await seedCompany();
    const lead = await seedColleague(company);

    await expect(openAndLookUp(lead)).resolves.toEqual(["acknowledged"]);
    await openAndLookUp(lead);
    expect(lookups).toHaveLength(1);
    await expect(costs()).resolves.toMatchObject([{ costMicros: 0 }]);
    expect(mockReportError).not.toHaveBeenCalled();

    const checkedAt = new Date(Date.now() - refreshMs - 1);
    await prisma.company.update({ where: { id: company.id }, data: { brandCheckedAt: checkedAt } });
    await openAndLookUp(lead);
    expect(lookups).toHaveLength(2);
  });

  it("remembers a paid answer that names no company", async () => {
    const lookups = answerFetch(BRAND_URL, () =>
      Response.json({ brand: null }, { headers: { "X-Credits-Used": "10" } }),
    );
    const company = await seedCompany();
    const lead = await seedColleague(company);

    await expect(openAndLookUp(lead)).resolves.toEqual(["acknowledged"]);
    await openAndLookUp(lead);

    expect(lookups).toHaveLength(1);
    await expect(costs()).resolves.toMatchObject([{ costMicros: PRICE }]);
    await expect(stored(company)).resolves.toMatchObject({
      brandCheckedAt: expect.any(Date),
      description: null,
      name: "Orbit",
    });
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("does not ask again when an earlier job stores its check just before", async () => {
    const lookups = answerBrand();
    const company = await seedCompany();
    const checkedAt = new Date();
    await open(await seedColleague(company));
    const findById = repositories.company.findById.bind(repositories.company);
    vi.spyOn(repositories.company, "findById").mockImplementationOnce(async (id) => {
      const unchecked = await findById(id);
      await prisma.company.update({ data: { brandCheckedAt: checkedAt }, where: { id } });
      return unchecked;
    });

    await expect(runJobs()).resolves.toEqual(["acknowledged"]);

    expect(lookups).toEqual([]);
    await expect(costs()).resolves.toMatchObject([{ costMicros: 0 }]);
    await expect(stored(company)).resolves.toMatchObject({ brandCheckedAt: checkedAt });
  });

  it("asks nobody for a lead that is deleted just before, and lets a colleague's lead ask", async () => {
    const lookups = answerBrand();
    const company = await seedCompany();
    const colleague = await seedColleague(company);
    await open(await seedColleague(company));
    const findById = repositories.lead.findById.bind(repositories.lead);
    vi.spyOn(repositories.lead, "findById").mockImplementationOnce(async (id) => {
      await prisma.lead.delete({ where: { id } });
      return findById(id);
    });

    await expect(runJobs()).resolves.toEqual(["acknowledged"]);

    expect(lookups).toEqual([]);
    await expect(costs()).resolves.toEqual([]);
    await expect(stored(company)).resolves.toMatchObject(UNTOUCHED);
    await openAndLookUp(colleague);
    expect(lookups).toHaveLength(1);
  });

  it.each([
    [
      "was charged",
      () => answerFailure("INTERNAL_ERROR", httpStatus.INTERNAL_SERVER_ERROR, "10"),
      PRICE,
    ],
    [
      "does not say what it cost",
      () => answerFetch(BRAND_URL, () => new Response(null, { status: httpStatus.BAD_GATEWAY })),
      engineConstants.companyBrand.maxCostMicros,
    ],
    [
      "can't be read",
      () =>
        answerFetch(BRAND_URL, () =>
          Response.json({ brand: "Orbit" }, { headers: { "X-Credits-Used": "10" } }),
        ),
      PRICE,
    ],
    [
      "never arrived",
      () => {
        const requests: Request[] = [];
        routeFetch(BRAND_URL, async (request) => {
          requests.push(request);
          throw new TypeError("The connection was lost");
        });
        return requests;
      },
      engineConstants.companyBrand.maxCostMicros,
    ],
  ])("never pays a second time after an answer that %s", async (_case, answer, costMicros) => {
    const lookups = answer();
    const company = await seedCompany();
    const lead = await seedColleague(company);

    await open(lead);
    const [job] = sentJobs;
    await runJobs();
    sentJobs.push(...(job === undefined ? [] : [job]));
    await expect(runJobs(2)).resolves.toEqual(["acknowledged"]);

    await expect(open(lead)).resolves.toMatchObject({ companyLookup: null });
    expect(sentJobs).toEqual([]);
    expect(lookups).toHaveLength(1);
    await expect(costs()).resolves.toMatchObject([{ costMicros }]);
    expect(mockReportError).toHaveBeenCalledOnce();
  });

  it("tries again after a failure that cost nothing", async () => {
    answerFailure("RATE_LIMITED", httpStatus.TOO_MANY_REQUESTS);
    const company = await seedCompany();
    const lead = await seedColleague(company);

    await expect(openAndLookUp(lead)).resolves.toEqual([{ retryAfterSeconds: 30 }]);
    await expect(stored(company)).resolves.toMatchObject(UNTOUCHED);

    answerBrand();
    await openAndLookUp(lead);
    await expect(stored(company)).resolves.toMatchObject(ORBIT_FACTS);
  });

  it("stops at the monthly limit of the organization, with a log line and no error", async () => {
    const lookups = answerBrand();
    const company = await seedCompany();
    const lead = await seedColleague(company);
    const spend = async (costMicros: number) =>
      prisma.providerUsage.create({
        data: { costMicros, operation, productId: product.id, provider: "context_dev", units: 0 },
      });
    await open(lead);
    await spend(monthlyMaxMicros - PRICE);
    const refused = {
      message: "monthly_limit_reached",
      operation,
      productId: product.id,
      leadId: lead.id,
    };

    const jobLines = await captureConsoleLines(async () => {
      await expect(runJobs()).resolves.toEqual(["acknowledged"]);
    });
    expect(loggedLines(jobLines, "monthly_limit_reached")).toEqual([refused]);

    const openLines = await captureConsoleLines(async () => {
      await expect(open(lead)).resolves.toMatchObject({ companyLookup: null });
    });
    expect(loggedLines(openLines, "monthly_limit_reached")).toEqual([refused]);
    expect(sentJobs).toEqual([]);
    expect(lookups).toEqual([]);
    await expect(stored(company)).resolves.toMatchObject(UNTOUCHED);
    expect(mockReportError).not.toHaveBeenCalled();

    await openAndLookUp(await seedColleague(company, await seedSubscriber("company-reader")));
    expect(lookups).toHaveLength(1);
  });

  it("asks nobody while the key is missing, and does not count that as a lookup", async () => {
    const company = await seedCompany();
    const lead = await seedColleague(company);
    await open(lead);
    env.CONTEXT_DEV_API_KEY = undefined;

    await runJobs();
    await open(lead);

    expect(sentJobs).toEqual([]);
    await expect(stored(company)).resolves.toMatchObject(UNTOUCHED);
  });

  it("opens the lead when the queue is down, and asks at the next opening", async () => {
    const company = await seedCompany();
    const lead = await seedColleague(company);
    failNextSend(new Error("Queue is down"));

    await expect(open(lead)).resolves.toMatchObject({ companyLookup: null, id: lead.id });
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { leadId: lead.id, phase: "company_brand_request" },
    });

    await open(lead);
    expect(sentJobs).toHaveLength(1);
  });

  it("stops waiting for a lookup that was lost, and asks again", async () => {
    const company = await seedCompany({
      brandRequestedAt: new Date(Date.now() - requestLifetimeMs - 1),
    });
    const lead = await seedColleague(company);

    await expect(leadService.find(viewerOf(lead))).resolves.toMatchObject({
      companyLookup: null,
    });
    await open(lead);

    expect(sentJobs).toHaveLength(1);
  });
});

describe("whose brand a website's answer is about on D1 (integration)", () => {
  const BAKERY = {
    description: "Bread and cake since 1998",
    linkedinUrl: "https://linkedin.com/company/oakbakery",
    name: "Oak Bakery",
  };
  const PAGE_BUILDER = {
    description: "Pages for everybody",
    domain: "pagebuilder.example",
    name: "Page Builder",
    socials: { linkedin: "https://www.linkedin.com/company/pagebuilder", x: "https://x.com/pages" },
  };

  it.each(["facebook.com", "de-de.facebook.com", "linktr.ee", "sites.google.com"])(
    "is not asked when the company only has a page on %s, which is not its website either",
    async (domain) => {
      const lookups = answerBrand();
      const company = await seedCompany({ ...BAKERY, domain });
      const lead = await seedOwnerOf(company);

      await expect(open(lead)).resolves.toMatchObject({
        companyDetails: { linkedinUrl: BAKERY.linkedinUrl, name: BAKERY.name, website: null },
        companyLookup: null,
      });

      expect(sentJobs).toEqual([]);
      expect(lookups).toEqual([]);
    },
  );

  it("is the network itself for those who work there", async () => {
    const lookups = answerBrand({ domain: "facebook.com", name: "Meta" });
    const company = await seedCompany({ domain: "facebook.com", name: "Facebook, Inc." });
    const lead = await seedOwnerOf(company);

    await openAndLookUp(lead);

    expect(lookups).toHaveLength(1);
    await expect(open(lead)).resolves.toMatchObject({
      companyDetails: {
        description: ORBIT_FACTS.description,
        website: "https://facebook.com/",
      },
    });
  });

  it("is dropped when another company runs the website, and never asked for again", async () => {
    const lookups = answerBrand(PAGE_BUILDER);
    const logo = answerImage(LOGO, "image/png");
    const company = await seedCompany({ ...BAKERY, domain: "pagebuilder.example" });
    const lead = await seedOwnerOf(company);

    await expect(openAndLookUp(lead)).resolves.toEqual(["acknowledged"]);
    await openAndLookUp(lead);

    await expect(stored(company)).resolves.toMatchObject({
      ...BAKERY,
      brandCheckedAt: expect.any(Date),
      industry: null,
      logoUrl: null,
      size: null,
      xUrl: null,
    });
    expect(logo).toEqual([]);
    expect(lookups).toHaveLength(1);
    await expect(costs()).resolves.toMatchObject([{ costMicros: PRICE }]);
  });

  it("is dropped for a company without a stored name when the lead's employer is another one", async () => {
    answerBrand(PAGE_BUILDER);
    const company = await seedCompany({ domain: "pagebuilder.example", name: null });
    const lead = await seedLead(product, {
      lead: { status: "contacted" },
      person: { company: BAKERY.name, companyId: company.id },
    });

    await openAndLookUp(lead);

    await expect(stored(company)).resolves.toMatchObject({ description: null, xUrl: null });
  });

  it.each([
    [
      "has a new name on the same LinkedIn page",
      { domain: "kestrel.example", linkedinUrl: ORBIT_FACTS.linkedinUrl, name: "Kestrel" },
      {},
    ],
    [
      "has another legal name than the website it is named after",
      { name: "Orbit GmbH" },
      { name: "Umlauf Betriebsgesellschaft" },
    ],
    ["shares a part of its name", { name: "Orbit Labs Holding" }, { domain: "orbitlabs.example" }],
    [
      "writes its name in one word",
      { domain: "obs.example", name: "OrbitStudio" },
      { name: "Orbit Studio" },
    ],
    ["has no name in the answer", { domain: "obs.example", name: "Observatory" }, { name: null }],
  ])("is kept when the company %s", async (_case, facts, brand) => {
    answerBrand({ socials: { linkedin: ORBIT.socials.linkedin, x: ORBIT.socials.x }, ...brand });
    const company = await seedCompany(facts);

    await openAndLookUp(await seedOwnerOf(company));

    await expect(stored(company)).resolves.toMatchObject({
      description: ORBIT_FACTS.description,
      xUrl: ORBIT_FACTS.xUrl,
    });
  });
});

describe("the logo of an opened lead's company on D1 (integration)", () => {
  async function logoOf(brand: object) {
    answerBrand(brand);
    const put = vi.spyOn(storageService, "putPublicObject");
    const company = await seedCompany();
    await openAndLookUp(await seedColleague(company));
    const { logoUrl, xUrl } = await stored(company);

    expect(xUrl).toBe(ORBIT_FACTS.xUrl);
    return { logoUrl, types: put.mock.calls.map(([, , mediaType]) => mediaType) };
  }

  const png = { ...picture(LOGO), mode: "light", type: "icon" };

  it("is the PNG among the others when the first one is an SVG", async () => {
    const requests = answerPage(ICON_SVG, () => new Response("<svg/>"));
    answerImage(LOGO, "image/png");

    const { logoUrl, types } = await logoOf({ icon: { light: picture(ICON_SVG) }, logos: [png] });

    expect(logoUrl).toMatch(/\.png$/);
    expect(types).toEqual(["image/png"]);
    expect(requests).toEqual([]);
  });

  it("is the next one when an SVG is served as a PNG", async () => {
    const disguised = "https://media.brand.dev/icon";
    answerPage(
      disguised,
      () => new Response("<svg/>", { headers: { "Content-Type": "image/png" } }),
    );
    answerImage(LOGO, "image/webp");

    const { logoUrl, types } = await logoOf({ icon: { light: picture(disguised) }, logos: [png] });

    expect(logoUrl).toMatch(/\.webp$/);
    expect(types).toEqual(["image/webp"]);
  });

  it.each([
    ["only SVGs are known", { icon: { light: picture(ICON_SVG) } }],
    ["it is on a private host", { icon: { light: picture("https://private.example/logo.png") } }],
  ])("stays empty when %s, and the facts are kept", async (_case, brand) => {
    await expect(logoOf(brand)).resolves.toEqual({ logoUrl: null, types: [] });
  });
});
