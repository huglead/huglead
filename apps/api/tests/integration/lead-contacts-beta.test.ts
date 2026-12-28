import { httpStatus, limits } from "@huglead/shared/constants";
import { type LeadDetailsDto, LeadResponseSchema } from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerAuthor } from "../helpers/author-question.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead, seedLeads } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { answerEmail, answerXAccount, seedReadyProduct } from "../helpers/lead-contacts.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedBetaOrganization,
} from "../helpers/organization-roster.js";
import { LINKEDIN_URL, X_URL } from "../helpers/person-lookups.js";
import { sessionClient } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { sendLeadsWithUncheckedLinks } = await import("../../src/engine/unchecked-links.js");

interface Owned {
  id: string;
  organizationId: string;
}

const LIMIT = limits.MAX_BETA_LEADS_PER_ACCOUNT;
const REDDIT_URL = "https://reddit.com/user/robin_orbit";
const ON_LINKEDIN: LeadSeed = {
  lead: { personKey: LINKEDIN_URL, status: "ready" },
  person: { linkedinUrl: LINKEDIN_URL, name: "Robin Orbit", profileUrl: LINKEDIN_URL },
  signal: { authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
};
const ON_REDDIT: LeadSeed = {
  lead: { personKey: REDDIT_URL, status: "ready" },
  person: { enrichedAt: new Date(), profileUrl: REDDIT_URL },
  signal: {
    authorHandle: "robin_orbit",
    authorProfileUrl: REDDIT_URL,
    source: "reddit",
    text: "I spent months developing Acmely, a tool against late payers",
  },
};
const web = sessionClient(app, mockGetSession);

let organization: OrganizationRoster;
let product: Subscriber;

async function call(method: string, { id, organizationId }: Owned, rest = ""): Promise<Response> {
  const body = method === "POST" ? {} : undefined;
  return web(
    organization.member,
    method,
    `/organizations/${organizationId}/leads/${id}${rest}`,
    body,
  );
}

async function read(lead: Owned): Promise<LeadDetailsDto> {
  const response = await call("GET", lead);
  expect(response.status).toBe(httpStatus.OK);

  return LeadResponseSchema.parse(await response.json()).data;
}

async function clickAndCheck(clicked: Owned): Promise<void> {
  const response = await call("POST", clicked, "/contact-lookup");
  expect(response.status).toBe(httpStatus.OK);
  await sendLeadsWithUncheckedLinks();
  await deliverJobs(sentJobs.splice(0));
}

async function reachLeadLimit(): Promise<void> {
  const { campaignId, id: productId, organizationId } = product;
  await seedLeads(product, LIMIT - 1 - (await prisma.lead.count()), "ready");
  await repositories.lead.upsertForPerson({
    accountLimit: LIMIT,
    campaignId,
    organizationId,
    personKey: "https://linkedin.com/in/kim-comet",
    productId,
    topScore: 80,
    topSignalId: null,
  });

  const { leadLimitReachedAt } = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
  });
  expect(leadLimitReachedAt).not.toBeNull();
}

async function spend(operation: string, costMicros: number): Promise<void> {
  await prisma.providerUsage.create({
    data: { costMicros, operation, productId: product.id, provider: "treg", units: 1 },
  });
}

beforeEach(async () => {
  env.OPENROUTER_API_KEY = "openrouter-test-key";
  env.SOCIALDATA_API_KEY = "socialdata-test-key";
  env.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
  answerAuthor();
  answerEmail();
  answerXAccount({ description: "Building Acmely" });
  sentJobs.length = 0;
  await resetEngine();
  organization = await seedBetaOrganization();
  product = await seedReadyProduct(organization);
});

afterEach(() => {
  env.OPENROUTER_API_KEY = undefined;
  env.SOCIALDATA_API_KEY = undefined;
  env.TREG_TOKEN = undefined;
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("finding contacts in the free beta, on D1 (integration)", () => {
  it.each([
    { reach: async () => undefined, when: "while it searches" },
    { reach: reachLeadLimit, when: "once its 500 leads are used up" },
  ])("works for an organization without a subscription $when", async ({ reach }) => {
    const [onLinkedIn, onReddit] = [
      await seedLead(product, ON_LINKEDIN),
      await seedLead(product, ON_REDDIT),
    ];
    await reach();
    await expect(read(onLinkedIn)).resolves.toMatchObject({ contactSearch: "available" });

    await clickAndCheck(onLinkedIn);

    await expect(read(onLinkedIn)).resolves.toMatchObject({
      contact: { email: "robin@orbit.example" },
      contactSearch: null,
    });
    await expect(read(onReddit)).resolves.toMatchObject({
      contact: { foundFrom: "own_site", foundThrough: "Acmely" },
      profiles: { x: { url: X_URL } },
    });
  });

  it("ends at $3 of contact searches and $0.50 of Reddit checks in 30 days", async () => {
    const [onLinkedIn, onReddit] = [
      await seedLead(product, ON_LINKEDIN),
      await seedLead(product, ON_REDDIT),
    ];
    await spend("lead.contact", 2_987_001);
    await spend("lead.reddit_links", 498_781);

    await clickAndCheck(onLinkedIn);

    await expect(read(onLinkedIn)).resolves.toMatchObject({
      contact: { email: null },
      contactSearch: "limit_reached",
    });
    await expect(read(onReddit)).resolves.toMatchObject({
      contact: { foundFrom: null },
      profiles: { x: null },
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
