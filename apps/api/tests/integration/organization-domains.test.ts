import { errors, httpStatus, time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { domainsClient, setUpInboxkit, SITE } from "../helpers/domains.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import type { FakeInboxkit } from "../helpers/fake-inboxkit.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession, mockReportError, mockReportMessage, mockSendPassed, mockSendRequest } =
  vi.hoisted(() => ({
    mockGetSession: vi.fn<() => Promise<unknown>>(),
    mockReportError: vi.fn(),
    mockReportMessage: vi.fn(),
    mockSendPassed: vi.fn(),
    mockSendRequest: vi.fn(),
  }));

vi.mock("../../src/env.js", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("../../src/env.js")>();
  return { env: { ...env, E2E: false } };
});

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

vi.mock("../../src/services/email.service.js", () => ({
  emailService: {
    sendCompanyCheckPassed: mockSendPassed,
    sendCompanyCheckRequest: mockSendRequest,
  },
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");
const { readCompany, tellAboutCheck, tellAboutChecks } =
  await import("../../src/engine/domains/company-check.js");

const web = sessionClient(app, mockGetSession);
const domains = domainsClient(web);

let inboxkit: FakeInboxkit;
let organization: OrganizationRoster;

async function seedWebsite({ organizationId }: OrganizationRoster, url: string | null) {
  await prisma.product.create({
    data: { competitors: [], name: "Acme", organizationId, status: "ready", url },
  });
}

async function seedCompany(url: string | null = `https://www.${SITE}`) {
  const seeded = await seedPaidOrganization();
  await seedWebsite(seeded, url);
  return seeded;
}

async function useLogin({ id }: SessionTestUser, email: string): Promise<void> {
  await prisma.user.update({ where: { id }, data: { email } });
}

async function messageOf(response: Response): Promise<unknown> {
  return Object(await response.json()).message;
}

async function expectRefusal(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  await expect(messageOf(response)).resolves.toBe(code);
}

async function passCheck({ organizationId }: OrganizationRoster): Promise<void> {
  await prisma.companyCheck.update({ where: { organizationId }, data: { passedAt: new Date() } });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.clearAllMocks();
  serveDurableObjects();
  inboxkit = setUpInboxkit();
  organization = await seedCompany();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await prisma.domain.deleteMany();
  await prisma.companyCheck.deleteMany();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("who sees Domains (integration)", () => {
  it("is off without one of the two flags, and every other route is a 404", async () => {
    const { owner } = organization;

    for (const flag of ["mailboxes", "send-from-huglead"]) {
      env.FEATURE_FLAGS_ON = [flag];
      const response = await web(
        owner,
        "GET",
        `/organizations/${organization.organizationId}/domains`,
      );
      await expect(response.json()).resolves.toMatchObject({ data: { status: "off" } });
    }

    expect((await domains.search(owner, organization)).status).toBe(httpStatus.NOT_FOUND);
    expect((await domains.buy(owner, organization, "getexample.com")).status).toBe(
      httpStatus.NOT_FOUND,
    );
    await expect(domains.requestCheck(owner, organization)).resolves.toBe(httpStatus.NOT_FOUND);
  });

  it.each([
    "INBOXKIT_API_KEY",
    "INBOXKIT_EVENTS_SECRET",
    "INBOXKIT_WORKSPACE_ID",
    "DOMAIN_REGISTRANT",
  ] as const)("is unavailable without %s, and every other route answers 503", async (name) => {
    env[name] = undefined;
    const { owner } = organization;
    const response = await web(
      owner,
      "GET",
      `/organizations/${organization.organizationId}/domains`,
    );

    await expect(response.json()).resolves.toMatchObject({ data: { status: "unavailable" } });
    expect((await domains.search(owner, organization)).status).toBe(httpStatus.SERVICE_UNAVAILABLE);
    expect((await domains.buy(owner, organization, "getexample.com")).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
    await expect(domains.requestCheck(owner, organization)).resolves.toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
    await expect(tellAboutChecks()).resolves.toBeUndefined();
    expect(inboxkit.requests).toEqual([]);
  });

  it("lets owners and admins buy, and members only look", async () => {
    const { admin, member, owner } = organization;

    await expect(domains.page(owner, organization)).resolves.toEqual({
      status: "on",
      company: "passed",
      domains: [],
      purchase: "open",
      site: SITE,
    });
    await expect(domains.page(admin, organization)).resolves.toMatchObject({ purchase: "open" });
    await expect(domains.page(member, organization)).resolves.toMatchObject({
      purchase: "admins_only",
    });

    expect((await domains.search(member, organization)).status).toBe(httpStatus.FORBIDDEN);
    await expectRefusal(
      await domains.buy(member, organization, "getexample.com"),
      httpStatus.FORBIDDEN,
      errors.FORBIDDEN,
    );
    await expect(domains.requestCheck(member, organization)).resolves.toBe(httpStatus.FORBIDDEN);
    expect(inboxkit.requests).toEqual([]);
  });

  it("sells nothing without a plan, and nothing to strangers", async () => {
    const other = await seedPaidOrganization();
    await endPlan(organization);

    expect((await domains.buy(organization.owner, organization, "getexample.com")).status).toBe(
      httpStatus.PAYMENT_REQUIRED,
    );
    expect((await domains.buy(other.owner, organization, "getexample.com")).status).toBe(
      httpStatus.NOT_FOUND,
    );
    expect(inboxkit.orders).toEqual([]);
  });
});

describe("looking for a domain (integration)", () => {
  it("suggests the first three names that can be bought", async () => {
    const { owner } = organization;

    await expect(domains.found(owner, organization)).resolves.toEqual({
      asked: null,
      suggestions: ["getexample.com", "useexample.com", "examplemail.com"],
    });

    inboxkit.offers.set("getexample.com", { available: false });
    inboxkit.offers.set("examplemail.com", { is_premium: true });
    inboxkit.offers.set("helloexample.com", { price: 20.01 });

    await expect(domains.found(owner, organization)).resolves.toEqual({
      asked: null,
      suggestions: ["useexample.com", "tryexample.com", "exampleapp.com"],
    });
  });

  it("says whether a name can be bought, and never suggests that one as well", async () => {
    const { owner } = organization;
    inboxkit.offers.set("taken.com", { available: false });

    await expect(domains.found(owner, organization, " GetExample ")).resolves.toEqual({
      asked: { isFree: true, name: "getexample.com" },
      suggestions: ["useexample.com", "examplemail.com", "helloexample.com"],
    });
    await expect(domains.found(owner, organization, "taken.com")).resolves.toEqual({
      asked: { isFree: false, name: "taken.com" },
      suggestions: ["getexample.com", "useexample.com", "examplemail.com"],
    });
  });

  it.each([
    { url: "https://app.front-fern.co.uk/pricing", first: "getfront-fern.com" },
    { url: "https://frontfern.vercel.app", first: "getfrontfern.com" },
  ])("names the company after $url", async ({ first, url }) => {
    const company = await seedCompany(url);
    await useLogin(company.owner, `owner-${company.organizationId}@${new URL(url).hostname}`);

    const { suggestions } = await domains.found(company.owner, company);
    expect(suggestions[0]).toBe(first);
  });

  it("suggests no name that is too long, and none after a page on another website", async () => {
    const label = "a".repeat(60);
    const companies = [
      await seedCompany(`https://${label}.com`),
      await seedCompany("https://github.com/acme"),
    ];
    const found = [];

    for (const company of companies) {
      await useLogin(company.owner, `${company.organizationId}@gmail.example`);
      await domains.requestCheck(company.owner, company);
      await passCheck(company);
      found.push((await domains.found(company.owner, company)).suggestions);
    }

    expect(found).toEqual([[`get${label}.com`, `use${label}.com`, `try${label}.com`], []]);
  });

  it("suggests nothing for a website name in other letters", async () => {
    const { hostname, href } = new URL("https://frontfärn.com");
    const company = await seedCompany(href);
    await useLogin(company.owner, `owner-${company.organizationId}@${hostname}`);

    await expect(domains.found(company.owner, company, "frontfarn")).resolves.toEqual({
      asked: { isFree: true, name: "frontfarn.com" },
      suggestions: [],
    });
  });

  it("refuses another ending or other letters without asking the vendor", async () => {
    for (const name of ["example.io", "exa mple", "exämple.com"]) {
      await expectRefusal(
        await domains.search(organization.owner, organization, name),
        httpStatus.BAD_REQUEST,
        errors.INVALID_DATA,
      );
    }

    expect(inboxkit.requests).toEqual([]);
  });

  it("searches five times a minute for a person, since everybody shares the vendor's limit", async () => {
    const statuses = [];

    for (let search = 0; search < 6; search += 1) {
      statuses.push((await domains.search(organization.owner, organization)).status);
    }

    expect(statuses.indexOf(httpStatus.TOO_MANY_REQUESTS)).toBe(5);
  });

  it("answers 503 while the vendor can't be reached", async () => {
    inboxkit.loseNextRequest("search");

    expect((await domains.search(organization.owner, organization)).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
  });

  it("answers 500 when our own database fails", async () => {
    vi.spyOn(prisma.companyCheck, "findUnique").mockRejectedValueOnce(new Error("D1 is down"));

    expect((await domains.search(organization.owner, organization)).status).toBe(
      httpStatus.INTERNAL_SERVER_ERROR,
    );
  });
});

describe("buying a domain (integration)", () => {
  it("orders it for a year from the wallet, forwards it to the website and shows it", async () => {
    const { admin, owner } = organization;
    const response = await domains.buy(admin, organization, "GetExample");

    expect(response.status).toBe(httpStatus.OK);
    await expect(response.json()).resolves.toMatchObject({
      data: { name: "getexample.com", state: "registering" },
    });
    expect(inboxkit.orders).toMatchObject([
      {
        contact_details: { first_name: "Ada", postal_code: "62701" },
        domain_forwarding_url: `https://www.${SITE}/`,
        domains: [{ name: "getexample.com", registration_years: 1 }],
        use_wallet_balance: true,
      },
    ]);
    await expect(domains.page(owner, organization)).resolves.toMatchObject({
      domains: [{ name: "getexample.com", state: "registering" }],
    });
    await expect(
      prisma.domain.findFirst({ where: { organizationId: organization.organizationId } }),
    ).resolves.toMatchObject({ status: "registering", userId: admin.id });
  });

  it("sells one domain to an organization, and one to a person", async () => {
    const { admin, owner } = organization;
    const second = await seedCompany();
    await prisma.organizationMember.create({
      data: { organizationId: second.organizationId, role: "owner", userId: owner.id },
    });
    await domains.buy(owner, organization, "getexample.com");

    await expectRefusal(
      await domains.buy(admin, organization, "useexample.com"),
      httpStatus.CONFLICT,
      errors.DOMAIN_LIMIT_REACHED,
    );
    await expectRefusal(
      await domains.buy(owner, second, "useexample.com"),
      httpStatus.CONFLICT,
      errors.DOMAIN_LIMIT_REACHED,
    );
    await expect(domains.page(owner, second)).resolves.toMatchObject({
      domains: [],
      purchase: "used",
    });
    expect(inboxkit.orders).toHaveLength(1);
  });

  it("orders once when two admins press at the same moment", async () => {
    const { admin, owner } = organization;
    const buyer = { organizationId: organization.organizationId };
    const { domainService } = await import("../../src/services/index.js");
    const pressed = await Promise.allSettled([
      domainService.buy({ ...buyer, name: "getexample.com", userId: owner.id }),
      domainService.buy({ ...buyer, name: "useexample.com", userId: admin.id }),
    ]);

    expect(pressed.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
    expect(pressed.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { message: errors.DOMAIN_LIMIT_REACHED, status: httpStatus.CONFLICT },
    });
    expect(inboxkit.orders).toHaveLength(1);
  });

  it("says that a name is taken when the vendor or another organization has it", async () => {
    const { owner } = organization;
    const other = await seedCompany();
    inboxkit.offers.set("taken.com", { available: false });
    await prisma.domain.create({
      data: { name: "getexample.com", organizationId: other.organizationId },
    });

    for (const name of ["taken.com", "getexample.com"]) {
      await expectRefusal(
        await domains.buy(owner, organization, name),
        httpStatus.CONFLICT,
        errors.DOMAIN_TAKEN,
      );
    }

    inboxkit.refuseNext("register", httpStatus.CONFLICT);
    await expectRefusal(
      await domains.buy(owner, organization, "useexample.com"),
      httpStatus.CONFLICT,
      errors.DOMAIN_TAKEN,
    );

    expect(mockReportMessage).not.toHaveBeenCalled();
    await expect(domains.page(owner, organization)).resolves.toMatchObject({
      domains: [],
      purchase: "open",
    });
  });

  it("buys and keeps nothing with too little money, tells us once, and sells later", async () => {
    const { owner } = organization;
    inboxkit.wallet = 5;

    for (const name of ["getexample.com", "useexample.com"]) {
      await expectRefusal(
        await domains.buy(owner, organization, name),
        httpStatus.SERVICE_UNAVAILABLE,
        errors.SERVICE_UNAVAILABLE,
      );
    }

    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("add money to the wallet"),
      "error",
      { extra: { status: httpStatus.PAYMENT_REQUIRED } },
    );
    await expect(domains.page(owner, organization)).resolves.toMatchObject({ domains: [] });

    inboxkit.wallet = 100;
    expect((await domains.buy(owner, organization, "getexample.com")).status).toBe(httpStatus.OK);
  });

  it("keeps nothing when the vendor gets too many requests", async () => {
    const { owner } = organization;
    inboxkit.refuseNext("register", httpStatus.TOO_MANY_REQUESTS);

    expect((await domains.buy(owner, organization, "getexample.com")).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("too many requests"),
      "error",
      { extra: undefined },
    );
    await expect(domains.page(owner, organization)).resolves.toMatchObject({ domains: [] });
  });

  it.each([
    { name: "gets lost", change: () => inboxkit.loseNextAnswer("register") },
    {
      name: "is an error",
      change: () => inboxkit.refuseNext("register", httpStatus.INTERNAL_SERVER_ERROR),
    },
    {
      name: "is a payment link",
      change: () =>
        inboxkit.answerNext("register", async () =>
          Response.json({
            error: false,
            url: "https://checkout.stripe.com/pay",
            domain_uids: ["d"],
          }),
        ),
    },
    {
      name: "can't be saved",
      change: () =>
        inboxkit.answerNext("register", async (next) => {
          vi.spyOn(prisma.domain, "updateMany").mockRejectedValueOnce(new Error("D1 is down"));
          await next();
          return undefined;
        }),
    },
  ])("shows that we check the order when its answer $name", async ({ change }) => {
    const { owner } = organization;
    change();

    const response = await domains.buy(owner, organization, "getexample.com");

    await expect(response.json()).resolves.toMatchObject({ data: { state: "checking" } });
    await expect(domains.page(owner, organization)).resolves.toMatchObject({
      domains: [{ name: "getexample.com", state: "checking" }],
      purchase: "used",
    });
    expect(mockReportError).toHaveBeenCalledOnce();
  });

  it("sells ten domains a day to all organizations together, and tells us when they are used up", async () => {
    const { claimPlaces } = await import("../../src/lib/claim-places.js");
    const day = { count: 10, key: "domains:orders", lifetimeMs: time.ONE_DAY };

    while ((await claimPlaces([day], { id: "another" })) !== null);

    await expectRefusal(
      await domains.buy(organization.owner, organization, "getexample.com"),
      httpStatus.SERVICE_UNAVAILABLE,
      errors.SERVICE_UNAVAILABLE,
    );
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("used up"),
      "error",
      { extra: undefined },
    );
    expect(inboxkit.orders).toEqual([]);

    vi.setSystemTime(Date.now() + time.ONE_DAY);
    expect((await domains.buy(organization.owner, organization, "getexample.com")).status).toBe(
      httpStatus.OK,
    );
  });
});

describe("the check of a company (integration)", () => {
  it("asks for a website first", async () => {
    const company = await seedCompany(null);

    await expect(domains.page(company.owner, company)).resolves.toMatchObject({
      company: "no_website",
      site: null,
    });
    await expect(domains.requestCheck(company.owner, company)).resolves.toBe(httpStatus.CONFLICT);
    await expectRefusal(
      await domains.buy(company.owner, company, "getexample.com"),
      httpStatus.FORBIDDEN,
      errors.COMPANY_CHECK_NEEDED,
    );
  });

  it("takes a login email below the website's host", async () => {
    await useLogin(organization.owner, `${organization.organizationId}@mail.${SITE}`);

    await expect(domains.page(organization.owner, organization)).resolves.toMatchObject({
      company: "passed",
    });
  });

  it.each([
    { loginHost: "gmail.com", url: "https://gmail.com" },
    { loginHost: "yahoo.es", url: "https://yahoo.es" },
    { loginHost: "yahoo.co.uk", url: "https://co.uk" },
    { loginHost: "acme.co.uk", url: "https://co.uk" },
  ])("has a person check a login at $loginHost for $url", async ({ loginHost, url }) => {
    const company = await seedCompany(url);
    await useLogin(company.owner, `${company.organizationId}@${loginHost}`);

    await expect(domains.page(company.owner, company)).resolves.toMatchObject({
      company: "unchecked",
    });
  });

  it("asks support once, lets the person buy after the yes, and tells them once", async () => {
    const { organizationId, owner } = organization;
    const login = `${organizationId}@gmail.example`;
    await useLogin(owner, login);

    await expect(domains.page(owner, organization)).resolves.toMatchObject({
      company: "unchecked",
    });
    await expectRefusal(
      await domains.search(owner, organization),
      httpStatus.FORBIDDEN,
      errors.COMPANY_CHECK_NEEDED,
    );

    const { domainService } = await import("../../src/services/index.js");
    const member = { organizationId, userId: owner.id };
    await Promise.all([domainService.requestCheck(member), domainService.requestCheck(member)]);
    await expect(domains.requestCheck(owner, organization)).resolves.toBe(httpStatus.OK);
    await tellAboutChecks();

    expect(mockSendRequest).toHaveBeenCalledExactlyOnceWith({
      idempotencyKey: expect.stringContaining(organizationId),
      loginEmail: login,
      organizationName: "Roster Organization",
      website: `https://www.${SITE}/`,
    });
    await expect(domains.page(owner, organization)).resolves.toMatchObject({ company: "waiting" });
    expect(mockSendPassed).not.toHaveBeenCalled();

    await passCheck(organization);
    await tellAboutChecks();
    await tellAboutChecks();

    expect(mockSendPassed).toHaveBeenCalledExactlyOnceWith({
      domainsUrl: `${env.APP_URL}/roster-${organizationId}/settings/domains`,
      idempotencyKey: expect.stringContaining(organizationId),
      organizationName: "Roster Organization",
      toEmail: login,
    });
    await expect(domains.page(owner, organization)).resolves.toMatchObject({ company: "passed" });
    expect((await domains.buy(owner, organization, "getexample.com")).status).toBe(httpStatus.OK);
  });

  it("asks support again when its email failed, and starts over for another website", async () => {
    const { organizationId, owner } = organization;
    await useLogin(owner, `${organizationId}@gmail.example`);
    mockSendRequest.mockRejectedValueOnce(new Error("Resend is down"));

    await domains.requestCheck(owner, organization);
    expect(mockReportError).toHaveBeenCalledOnce();
    await tellAboutChecks();
    expect(mockSendRequest).toHaveBeenCalledTimes(2);

    await passCheck(organization);
    await prisma.product.update({
      where: { organizationId },
      data: { url: "https://bolt.example" },
    });

    await expect(domains.page(owner, organization)).resolves.toMatchObject({
      company: "unchecked",
    });
  });

  it("lets one page on a shared host pass, and a whole website of their own", async () => {
    const { organizationId, owner } = organization;
    const moveTo = async (url: string) => {
      await prisma.product.update({ where: { organizationId }, data: { url } });
      return (await domains.page(owner, organization)).company;
    };
    await useLogin(owner, `${organizationId}@gmail.example`);

    await domains.requestCheck(owner, organization);
    await passCheck(organization);
    await expect(moveTo(`https://${SITE}/en`)).resolves.toBe("passed");

    await expect(moveTo("https://github.com/acme")).resolves.toBe("unchecked");
    await domains.requestCheck(owner, organization);
    expect(mockSendRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({ website: "https://github.com/acme" }),
    );
    await passCheck(organization);
    await expect(moveTo("https://github.com/acme")).resolves.toBe("passed");
    await expect(moveTo("https://github.com/bolt")).resolves.toBe("unchecked");
  });

  it("needs no check once the login email fits, and writes to nobody who is gone", async () => {
    const { owner } = organization;
    await expect(domains.requestCheck(owner, organization)).resolves.toBe(httpStatus.OK);
    expect(mockSendRequest).not.toHaveBeenCalled();

    const { organizationId } = organization;
    const check = { organizationId, requestedAt: new Date(), website: `https://${SITE}/` };
    await tellAboutCheck({ ...check, passedAt: null, userId: null });
    expect(mockSendRequest).not.toHaveBeenCalled();
    await expect(readCompany({ organizationId, userId: "u_gone" })).resolves.toMatchObject({
      standing: "unchecked",
    });
  });
});
