import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema } from "@huglead/shared/dtos";
import { templateSteps } from "@huglead/shared/sequence";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCampaign, createProduct } from "../helpers/campaign-product.js";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { seedPost } from "../helpers/content-posts.js";
import { serveInboxkit } from "../helpers/domains.js";
import {
  documentedRoutes,
  requestFor,
  type ServedRoute,
  urlFor,
} from "../helpers/openapi-requests.js";
import { setUpSending } from "../helpers/sending.js";
import { stepsRightAway } from "../helpers/sequence-steps.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";
import { leastWebRoles, webCounterparts } from "../helpers/web-roles.js";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");
const { seedLead } = await import("../helpers/engine-leads.js");
const { endPlan, removeSeededOrganizations, seedPaidOrganization } =
  await import("../helpers/organization-roster.js");

const web = sessionClient(app, mockGetSession);

const SEQUENCE_PATH = "/api/organizations/{organizationId}/campaigns/{campaignId}/sequence";
const LEAD_SEQUENCE_PATH = "/api/organizations/{organizationId}/leads/{leadId}/sequence";

const possibleBodies: Readonly<Record<string, object>> = {
  [`POST ${SEQUENCE_PATH}/done`]: { version: 1 },
  [`POST ${SEQUENCE_PATH}/redo`]: { version: 1 },
  [`POST ${SEQUENCE_PATH}/start`]: { timeZone: "Europe/Berlin", version: 1 },
  [`POST ${SEQUENCE_PATH}/undo`]: { version: 1 },
  [`PUT ${SEQUENCE_PATH}/steps`]: { steps: templateSteps("emails"), version: 1 },
  [`POST ${SEQUENCE_PATH}`]: {
    template: "blank",
    version: 0,
  },
  [`PUT ${LEAD_SEQUENCE_PATH}`]: { isStopped: true },
  "POST /api/organizations/{organizationId}/content/posts/{postId}/schedule": {
    scheduledAt: new Date(Date.now() + time.ONE_DAY).toISOString(),
  },
  "POST /api/organizations/{organizationId}/domains": { name: "getacme.com" },
};

const organizationRoutes = [...documentedRoutes(app)]
  .filter(([, { path }]) => path.includes("{organizationId}"))
  .map(([key, definition]) => {
    const { method, path } = definition;
    const request = requestFor(definition, { body: possibleBodies[key] });
    const route = { method: method.toUpperCase(), path, request };

    return [key, route, leastWebRoles[key]] as const;
  });

const contentRoutes = organizationRoutes.filter(([, { path }]) => path.includes("/content"));

const routesOfTools: ReadonlySet<string> = new Set(Object.values(webCounterparts).flat());

const recordRoutes = organizationRoutes.filter(
  ([, { request }]) => Object.keys(request.params).length > 1,
);

async function seedTarget() {
  const { admin, member, organizationId, owner } = await seedPaidOrganization();
  const product = await createProduct({
    organizationId,
    url: `https://${organizationId}.example`,
    name: "Acme",
    status: "ready",
    competitors: [],
    painPoints: [],
    exclusions: [],
  });
  const now = new Date();
  const [
    { campaignId },
    { id: leadId },
    { id: inviteId },
    { id: connectionId },
    { id: accountId },
    { id: postId },
  ] = await Promise.all([
    addCampaign(product),
    seedLead(product, {
      lead: { status: "ready" },
      person: { profileUrl: `https://linkedin.com/in/${randomUUID()}` },
      signal: null,
    }),
    prisma.organizationInvite.create({
      data: {
        organizationId,
        email: `${randomUUID()}@example.com`,
        role: "member",
        token: randomUUID(),
        invitedById: owner.id,
        lastSentAt: new Date(Date.now() - time.ONE_DAY),
        expiresAt: new Date(Date.now() + time.ONE_DAY),
      },
    }),
    prisma.sendingAccount.create({
      data: {
        attemptedAt: now,
        connectedAt: now,
        kind: "linkedin",
        organizationId,
        state: randomUUID(),
        unipileAccountId: randomUUID(),
        userId: owner.id,
      },
    }),
    prisma.contentAccount.create({
      data: {
        adaptlyAccountId: randomUUID(),
        attemptedAt: now,
        connectedAt: now,
        knownAccountIds: [],
        linkToken: randomUUID(),
        network: "linkedin",
        organizationId,
        state: randomUUID(),
        userId: owner.id,
      },
    }),
    seedPost(organizationId, { linkedin: "A village keeps its clock wrong." }),
  ]);
  await prisma.campaignSequence.create({
    data: {
      campaign: { connect: { id: campaignId } },
      change: {
        create: {
          campaign: { connect: { id: campaignId } },
          steps: stepsRightAway("visit"),
          template: "blank",
        },
      },
    },
  });

  return {
    admin,
    ids: {
      accountId,
      campaignId,
      connectionId,
      inviteId,
      leadId,
      network: "linkedin",
      organizationId,
      postId,
      userId: admin.id,
    },
    member,
    owner,
  };
}

async function seedStranger(): Promise<SessionTestUser> {
  const { owner } = await seedPaidOrganization();
  await prisma.user.update({
    where: { id: owner.id },
    data: { paddleCustomerId: `ctm_${owner.id}` },
  });

  return owner;
}

type TargetIds = Awaited<ReturnType<typeof seedTarget>>["ids"];

async function failSending({ postId }: TargetIds): Promise<void> {
  await prisma.contentPost.update({
    where: { id: postId },
    data: { status: "out", versions: { updateMany: { data: { state: "failed" }, where: {} } } },
  });
}

const routesOfStarted = ["done", "edit", "status"].map((action) => `${SEQUENCE_PATH}/${action}`);

async function startSequenceOf(
  { campaignId }: TargetIds,
  { id: senderId }: SessionTestUser,
): Promise<void> {
  await prisma.campaignSequence.update({
    where: { campaignId },
    data: { senderId, status: "paused" },
  });
}

async function enterSequence({ campaignId, leadId }: TargetIds): Promise<void> {
  await prisma.sequenceLead.create({
    data: { campaignId, enteredAt: new Date(), leadId, stepId: randomUUID() },
  });
}

async function call(
  user: SessionTestUser,
  ids: TargetIds,
  route: ServedRoute,
): Promise<{ message: string | undefined; status: number }> {
  const url = urlFor(route, ids).slice("/api".length);
  const res = await web(user, route.method, url, route.request.body);
  const body = ErrorResponseSchema.safeParse(await res.json());

  return { message: body.data?.message, status: res.status };
}

async function stored({ organizationId }: TargetIds) {
  return prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    include: {
      billingAddress: true,
      companyCheck: true,
      campaigns: {
        include: { sequence: true, sequenceChanges: true },
        orderBy: { id: "asc" },
      },
      contentAccounts: true,
      contentPosts: { include: { versions: true } },
      contentSettings: true,
      domains: true,
      invites: true,
      leadEvents: true,
      leadMessages: true,
      leads: true,
      members: { orderBy: { userId: "asc" } },
      product: true,
      sendingAccounts: true,
      subscription: true,
    },
  });
}

const NOT_FOUND = { message: errors.NOT_FOUND, status: httpStatus.NOT_FOUND };
const FORBIDDEN = { message: errors.FORBIDDEN, status: httpStatus.FORBIDDEN };

beforeEach(() => {
  setUpSending();
  serveInboxkit();
  env.FEATURE_FLAGS_ON = [...env.FEATURE_FLAGS_ON, "campaign-sequence"];
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("who may call the routes of an organization (integration)", () => {
  it("knows the least role for exactly the organization routes of the OpenAPI document", () => {
    expect(organizationRoutes.map(([key]) => key).toSorted()).toEqual(
      Object.keys(leastWebRoles).toSorted(),
    );
  });

  it.each(recordRoutes)(
    "answers %s to the owner, who reaches the seeded record",
    async (_key, route) => {
      const { ids, owner } = await seedTarget();
      if (route.path.endsWith("/send")) {
        await failSending(ids);
      } else if (routesOfStarted.includes(route.path)) {
        await startSequenceOf(ids, owner);
      } else if ([LEAD_SEQUENCE_PATH, `${SEQUENCE_PATH}/leads/{leadId}`].includes(route.path)) {
        await enterSequence(ids);
      }

      await expect(call(owner, ids, route)).resolves.toMatchObject({ status: httpStatus.OK });
    },
  );

  it("lets the least role in at every route that an assistant's tool stands for", async () => {
    const { ids, ...people } = await seedTarget();
    const routes = organizationRoutes.filter(([key]) => routesOfTools.has(key));
    const statuses: Record<string, number> = {};

    for (const [key, route, leastRole = "owner"] of routes) {
      statuses[key] = (await call(people[leastRole], ids, route)).status;
    }

    expect(statuses).toEqual({
      ...Object.fromEntries([...routesOfTools].map((key) => [key, httpStatus.OK])),
      "POST /api/organizations/{organizationId}/campaigns": httpStatus.CREATED,
    });
  });

  it.each(organizationRoutes)(
    "answers %s with 404 to a signed-in stranger, and changes nothing",
    async (_key, route) => {
      const [{ ids }, stranger] = await Promise.all([seedTarget(), seedStranger()]);
      const before = await stored(ids);

      await expect(call(stranger, ids, route)).resolves.toEqual(NOT_FOUND);
      await expect(stored(ids)).resolves.toEqual(before);
    },
  );

  it.each(organizationRoutes.filter(([, , leastRole]) => leastRole !== "member"))(
    "answers %s with 403 to a member of a paying organization, and changes nothing",
    async (_key, route) => {
      const { ids, member } = await seedTarget();
      const before = await stored(ids);

      await expect(call(member, ids, route)).resolves.toEqual(FORBIDDEN);
      await expect(stored(ids)).resolves.toEqual(before);
    },
  );

  it.each(organizationRoutes.filter(([, , leastRole]) => leastRole === "owner"))(
    "answers %s with 403 to an admin of a paying organization, and changes nothing",
    async (_key, route) => {
      const { admin, ids } = await seedTarget();
      const before = await stored(ids);

      await expect(call(admin, ids, route)).resolves.toEqual(FORBIDDEN);
      await expect(stored(ids)).resolves.toEqual(before);
    },
  );

  it.each(["owner", "admin", "member"] as const)(
    "answers the content routes with 402 to the %s of a closed organization, and changes nothing",
    async (role) => {
      const { ids, ...people } = await seedTarget();
      await endPlan(ids);
      const before = await stored(ids);
      const statuses: Record<string, number> = {};

      for (const [key, route] of contentRoutes) {
        statuses[key] = (await call(people[role], ids, route)).status;
      }

      expect(statuses).toEqual({
        ...Object.fromEntries(contentRoutes.map(([key]) => [key, httpStatus.PAYMENT_REQUIRED])),
        "GET /api/organizations/{organizationId}/content": httpStatus.OK,
      });
      await expect(stored(ids)).resolves.toEqual(before);
    },
  );
});
