import { errors, limits } from "@huglead/shared/constants";
import {
  CampaignListResponseSchema,
  CreatedCampaignResponseSchema,
  ErrorResponseSchema,
  LeadUsageResponseSchema,
} from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCampaign } from "../helpers/campaign-product.js";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { seedLeads } from "../helpers/engine-leads.js";
import { answerModel } from "../helpers/engine-profile.js";
import { deliverGradeJobs, newSignal, phraseQuery, resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { answerGrades } from "../helpers/grader.js";
import { deleteStarters, seedOwned, setCreator } from "../helpers/preview.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { issue, lastDay, mockGetSession, reportError, signer, stranger } = await vi.hoisted(
  async () => {
    const { newLicenseSigner } = await import("../helpers/license-keys.js");
    const keySigner = newLicenseSigner();
    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const expiresOn = tomorrow.toISOString().slice(0, 10);
    const terms = {
      version: 2,
      userId: "licensed-user",
      host: "leads.example",
      expiresOn,
    };
    const issueWith = (signedBy: typeof keySigner, changes: object = {}) =>
      signedBy.sign(JSON.stringify({ ...terms, ...changes }));

    process.env.APP_URL = `https://${terms.host}`;
    process.env.ACCOUNT_LICENSE_KEY = issueWith(keySigner);
    process.env.OPENROUTER_API_KEY = "openrouter-test-key";

    return {
      issue: (changes?: object) => issueWith(keySigner, changes),
      lastDay: expiresOn,
      mockGetSession: vi.fn<() => Promise<unknown>>(),
      reportError: vi.fn<typeof import("../../src/lib/error-reporting.js").reportError>(),
      signer: keySigner,
      stranger: issueWith(newLicenseSigner()),
    };
  },
);

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("../../src/constants/license.constant.js", () => ({
  LICENSE_PUBLIC_KEY: signer.publicKey,
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError,
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { cronExpressions, runCron } = await import("../../src/cron.js");
const { resumeStoppedSearches } = await import("../../src/engine/resume-searches.js");
const { storeSignals } = await import("../../src/engine/signals.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");
const { openLicenseKey } = await import("../../src/lib/license-key.js");

const LIMIT = limits.MAX_BETA_LEADS_PER_ACCOUNT;
const TEST_TIMEOUT_MS = 60_000;
const LICENSED = { id: "licensed-user", email: "licensed@studio.example" };
const OTHER = { id: "other-user", email: "other@studio.example" };

const web = sessionClient(app, mockGetSession);

type Product = Awaited<ReturnType<typeof seedOwned>>;

async function seedStopped(user: SessionTestUser): Promise<Product> {
  const product = await seedOwned(user);
  const { organizationId: id } = product;
  await setCreator(id, user.id);
  await repositories.organization.startBeta(id, new Date());
  await prisma.organization.update({ where: { id }, data: { leadLimitReachedAt: new Date() } });

  return product;
}

async function stoppedIds(): Promise<string[]> {
  const rows = await prisma.organization.findMany({
    where: { leadLimitReachedAt: { not: null } },
  });

  return rows.map(({ id }) => id);
}

async function limitsOf(user: SessionTestUser, { organizationId }: Product) {
  const campaigns = await web(user, "GET", `/organizations/${organizationId}/campaigns`);
  const usage = await web(user, "GET", `/organizations/${organizationId}/lead-usage`);

  return {
    active: CampaignListResponseSchema.parse(await campaigns.json()).data.activeLimit,
    usage: LeadUsageResponseSchema.parse(await usage.json()).data,
  };
}

async function addedCampaigns(user: SessionTestUser, product: Product): Promise<unknown[]> {
  const path = `/organizations/${product.organizationId}/campaigns`;
  await addCampaign(product);
  const { campaignId } = await addCampaign(product, { status: "paused" });
  const resumed = await web(user, "PUT", `${path}/${campaignId}/status`, { status: "active" });

  for (let count = 3; count < limits.MAX_CAMPAIGNS; count += 1) {
    await addCampaign(product, { status: "paused" });
  }

  const created = await web(user, "POST", path, { name: "Dental", idealCustomer: "Clinics" });

  return [
    resumed.ok || ErrorResponseSchema.parse(await resumed.json()).message,
    created.ok
      ? CreatedCampaignResponseSchema.parse(await created.json()).data.campaign.state
      : ErrorResponseSchema.parse(await created.json()).message,
  ];
}

async function findLead(product: Product): Promise<number> {
  const { organizationId } = product;
  const { query } = await subscribeProduct(phraseQuery(product, organizationId), new Date());
  await storeSignals(query, [newSignal(randomUUID())], new Date());
  await deliverGradeJobs();

  return prisma.lead.count({ where: { organizationId } });
}

beforeEach(async () => {
  reportError.mockReset();
  await resetEngine();
  await deleteStarters();
  installFetchRoutes();

  for (const user of [LICENSED, OTHER]) {
    await prisma.user.create({ data: { ...user, name: "Robin Invented", emailVerified: true } });
  }
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await deleteStarters();
  await prisma.$disconnect();
});

describe("an account license (integration)", () => {
  it(
    "restarts and lifts the limits of every organization its user created, and of no other, until it ends",
    async () => {
      const first = await seedStopped(LICENSED);
      const second = await seedStopped(LICENSED);
      const other = await seedStopped(OTHER);
      await seedLeads(first, LIMIT, "ready");
      await seedLeads(other, LIMIT, "ready");

      await runCron(cronExpressions.everyFiveMinutes);
      await expect(stoppedIds()).resolves.toEqual([other.organizationId]);

      const lifted = { active: null, usage: { found: LIMIT, license: null, limit: null } };
      const limited = { active: 2, usage: { found: LIMIT, license: null, limit: LIMIT } };
      await expect(limitsOf(LICENSED, first)).resolves.toEqual(lifted);
      await expect(limitsOf(LICENSED, second)).resolves.toEqual(lifted);
      await expect(limitsOf(OTHER, other)).resolves.toEqual(limited);

      answerModel({});
      await expect(addedCampaigns(LICENSED, first)).resolves.toEqual([true, "starting"]);
      await expect(addedCampaigns(OTHER, other)).resolves.toEqual([
        errors.ACTIVE_CAMPAIGN_LIMIT_REACHED,
        errors.CAMPAIGN_LIMIT_REACHED,
      ]);

      await settleBackgroundWork();
      sentJobs.length = 0;
      answerGrades();
      await expect(findLead(first)).resolves.toBe(LIMIT + 1);
      await expect(findLead(other)).resolves.toBe(LIMIT);

      vi.useFakeTimers({ now: Date.parse(`${lastDay}T23:59:59.999Z`) + 1, toFake: ["Date"] });
      await expect(limitsOf(LICENSED, first)).resolves.toEqual({
        active: 2,
        usage: { found: LIMIT + 1, license: null, limit: LIMIT },
      });
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ["is missing", false, 0, ""],
    ["is malformed", false, 1, "secret-1"],
    ["was signed by somebody else", false, 1, stranger],
    ["is of version 1", false, 1, issue({ version: 1, licensee: "Acme Studio" })],
    ["is for another host", false, 1, issue({ host: "www.leads.example" })],
    ["has expired", false, 0, issue({ expiresOn: "2026-03-01" })],
    ["holds", true, 0, issue()],
  ])("a key that %s lifts the limits: %s", async (_case, isLifted, reports, licenseKey) => {
    const { organizationId } = await seedStopped(LICENSED);
    vi.stubEnv("ACCOUNT_LICENSE_KEY", licenseKey);
    vi.resetModules();
    const { restartLicensedAccount, unlessLicensedAccount } =
      await import("../../src/lib/account-license.js");

    await expect(unlessLicensedAccount(organizationId, Promise.resolve(LIMIT))).resolves.toBe(
      isLifted ? null : LIMIT,
    );
    await expect(restartLicensedAccount()).resolves.toEqual(isLifted ? [organizationId] : []);
    expect(reportError).toHaveBeenCalledTimes(reports);
  });

  it("holds up no other account when its own restart fails", async () => {
    const licensed = await seedStopped(LICENSED);
    await seedStopped(OTHER);
    await seedLeads(licensed, LIMIT, "ready");
    await prisma.$executeRaw`
      CREATE TRIGGER "fail_restart" BEFORE UPDATE ON "organization"
      WHEN OLD."createdByUserId" = 'licensed-user' BEGIN SELECT RAISE(ABORT, 'D1 is down'); END
    `;

    try {
      await resumeStoppedSearches();
    } finally {
      await prisma.$executeRaw`DROP TRIGGER "fail_restart"`;
    }

    await expect(stoppedIds()).resolves.toEqual([licensed.organizationId]);
    expect(reportError).toHaveBeenCalledOnce();
  });

  it("is no license for a whole installation", async () => {
    await expect(openLicenseKey(issue(), signer.publicKey)).rejects.toThrow();
  });
});
