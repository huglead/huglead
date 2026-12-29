import { limits } from "@huglead/shared/constants";
import { LeadUsageResponseSchema } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import * as z from "zod";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { seedLeads } from "../helpers/engine-leads.js";
import {
  deliverGradeJobs,
  newSignal,
  phraseQuery,
  resetEngine,
  storedQuery,
} from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { answerGrades } from "../helpers/grader.js";
import { deleteStarters, seedOwned, seedStarter, setCreator } from "../helpers/preview.js";
import { sessionClient } from "../helpers/session-client.js";

const { license, mockGetSession } = await vi.hoisted(async () => {
  const { newLicenseSigner } = await import("../helpers/license-keys.js");
  const signer = newLicenseSigner();
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const expiresOn = tomorrow.toISOString().slice(0, 10);

  process.env.APP_URL = "https://leads.acme.example";
  process.env.LICENSE_KEY = signer.issue({ expiresOn });
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";

  return {
    license: { expiresOn, publicKey: signer.publicKey },
    mockGetSession: vi.fn<() => Promise<unknown>>(),
  };
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("../../src/constants/license.constant.js", () => ({
  LICENSE_PUBLIC_KEY: license.publicKey,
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
const { dispatchDueQueries } = await import("../../src/engine/dispatcher.js");
const { storeSignals } = await import("../../src/engine/signals.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");
const { getStarted } = await import("../../src/engine/tools/get-started.tool.js");
const { callTool } = await import("../../src/mcp/call-tool.js");

const LIMIT = limits.MAX_BETA_LEADS_PER_ACCOUNT;
const LAST_MOMENT = Date.parse(`${license.expiresOn}T23:59:59.999Z`);
const TEST_TIMEOUT_MS = 60_000;
const NEEDS_A_KEY =
  "This account has reached its limit of 500 people checked, which is as far as this installation goes without a license key, so Huglead has stopped looking for new people. Only the ones who fit become leads. Tell the founder that all their leads stay and that they can go on working with them. A license key lifts the limit: they get one by writing to hello@huglead.com, and it goes into LICENSE_KEY on the api.";
const ContentSchema = z.tuple([z.object({ text: z.string() })]);

const web = sessionClient(app, mockGetSession);

beforeEach(async () => {
  await resetEngine();
  await deleteStarters();
  installFetchRoutes();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await deleteStarters();
  await prisma.$disconnect();
});

it(
  "a license key on a self-hosted installation starts a stopped search again, has more than 500 people checked, and stops after its last day (integration)",
  async () => {
    const founder = await seedStarter(`${randomUUID()}@studio.example`);
    const product = await seedOwned(founder);
    const { id: productId, organizationId } = product;
    await setCreator(organizationId, founder.id);
    await repositories.organization.startBeta(organizationId, new Date());
    const { query } = await subscribeProduct(phraseQuery(product, "late invoices"), new Date());
    answerGrades();

    const findLeads = async (...posts: string[]) => {
      await storeSignals(
        query,
        posts.map((post) => newSignal(post)),
        new Date(),
      );
      await deliverGradeJobs();
      return prisma.lead.count();
    };
    const usage = async () => {
      const path = `/organizations/${organizationId}/lead-usage`;
      const response = await web(founder, "GET", path);
      return LeadUsageResponseSchema.parse(await response.json()).data;
    };

    await seedLeads(product, LIMIT, "ready");
    await repositories.lead.upsertForPerson({
      accountLimit: LIMIT,
      campaignId: productId,
      organizationId,
      personKey: randomUUID(),
      productId,
      topScore: 80,
      topSignalId: null,
    });
    await dispatchDueQueries();
    await expect(storedQuery(query)).resolves.toMatchObject({ status: "stopped" });

    await runCron(cronExpressions.everyFiveMinutes);
    await expect(storedQuery(query)).resolves.toMatchObject({ status: "active" });
    sentJobs.length = 0;
    await expect(findLeads("a", "b", "c")).resolves.toBe(LIMIT + 3);
    await expect(usage()).resolves.toEqual({ found: LIMIT + 3, license: null, limit: null });

    vi.useFakeTimers({ now: LAST_MOMENT, toFake: ["Date"] });
    await expect(findLeads("d")).resolves.toBe(LIMIT + 4);

    vi.setSystemTime(LAST_MOMENT + 1);
    await expect(findLeads("e")).resolves.toBe(LIMIT + 4);
    await dispatchDueQueries();
    await expect(storedQuery(query)).resolves.toMatchObject({ status: "stopped" });
    await expect(usage()).resolves.toEqual({
      found: LIMIT + 4,
      license: { status: "expired", expiresOn: license.expiresOn },
      limit: LIMIT,
    });

    const { content } = await callTool(
      getStarted,
      { ipAddress: "198.51.100.20", user: { ...founder, name: "Robin Invented" } },
      {},
    );
    expect(ContentSchema.parse(content)[0].text).toContain(NEEDS_A_KEY);
  },
  TEST_TIMEOUT_MS,
);
