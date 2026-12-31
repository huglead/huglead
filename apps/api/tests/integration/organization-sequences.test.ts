import { errors, httpStatus } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  PickedSequenceResponseSchema,
  type SequenceDto,
  SequenceResponseSchema,
  type SequencesDto,
  SequencesResponseSchema,
} from "@huglead/shared/dtos";
import { SequenceStepsSchema } from "@huglead/shared/sequence";
import type { PickSequenceBody } from "@huglead/shared/validators";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("paid"));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");
const { addCampaign, createProduct } = await import("../helpers/campaign-product.js");

const web = sessionClient(app, mockGetSession);

const NOTHING = { accepted: 0, contacted: 0, invited: 0, leads: 0, replied: 0 };

interface Organization extends OrganizationRoster {
  campaignId: string;
  otherCampaignId: string;
}

let organization: Organization;

async function seedOrganization(): Promise<Organization> {
  const roster = await seedPaidOrganization();
  const product = await createProduct({
    organizationId: roster.organizationId,
    name: "Acme",
    status: "ready",
    competitors: [],
    painPoints: [],
  });
  const { campaignId: otherCampaignId } = await addCampaign(product, { name: "Clinics" });

  return { ...roster, campaignId: product.id, otherCampaignId };
}

function sequencePath(campaignId = organization.campaignId): string {
  return `/organizations/${organization.organizationId}/campaigns/${campaignId}/sequence`;
}

async function pick(
  body: PickSequenceBody,
  user: SessionTestUser = organization.admin,
  campaignId = organization.campaignId,
): Promise<Response> {
  return web(user, "POST", sequencePath(campaignId), body);
}

async function picked(body: PickSequenceBody): Promise<SequenceDto> {
  const response = await pick(body);
  expect(response.status).toBe(httpStatus.OK);

  return PickedSequenceResponseSchema.parse(await response.json()).data;
}

async function read(user: SessionTestUser = organization.member): Promise<SequenceDto | null> {
  const response = await web(user, "GET", sequencePath());
  expect(response.status).toBe(httpStatus.OK);

  return SequenceResponseSchema.parse(await response.json()).data;
}

async function list(user: SessionTestUser = organization.member): Promise<SequencesDto> {
  const response = await web(
    user,
    "GET",
    `/organizations/${organization.organizationId}/sequences`,
  );
  expect(response.status).toBe(httpStatus.OK);

  return SequencesResponseSchema.parse(await response.json()).data;
}

async function refusalOf(request: Promise<Response>): Promise<{ message: string; status: number }> {
  const response = await request;
  const { message } = ErrorResponseSchema.parse(await response.json());

  return { message, status: response.status };
}

async function storedChanges(): Promise<number> {
  return prisma.sequenceChange.count({
    where: { campaign: { organizationId: organization.organizationId } },
  });
}

const NOT_FOUND = { message: errors.NOT_FOUND, status: httpStatus.NOT_FOUND };
const CHANGED = { message: errors.SEQUENCE_CHANGED, status: httpStatus.CONFLICT };
const STARTED = { message: errors.SEQUENCE_STARTED, status: httpStatus.CONFLICT };
const UNPAID = {
  message: errors.ORGANIZATION_ACCESS_RESTRICTED,
  status: httpStatus.PAYMENT_REQUIRED,
};

beforeEach(async () => {
  env.FEATURE_FLAGS_ON = ["campaign-sequence", "send-from-huglead"];
  organization = await seedOrganization();
});

afterEach(async () => {
  env.FEATURE_FLAGS_ON = [];
  vi.restoreAllMocks();
  await settleBackgroundWork();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("who has sequences (integration)", () => {
  it.each([[[]], [["campaign-sequence"]], [["send-from-huglead"]]])(
    "is nobody with only %j switched on",
    async (flags) => {
      env.FEATURE_FLAGS_ON = flags;

      await expect(list(organization.owner)).resolves.toEqual({ status: "off" });
      await expect(refusalOf(web(organization.member, "GET", sequencePath()))).resolves.toEqual(
        NOT_FOUND,
      );
      await expect(refusalOf(pick({ template: "warm", version: 0 }))).resolves.toEqual(NOT_FOUND);
      await expect(storedChanges()).resolves.toBe(0);
    },
  );

  it("is a member with both, who sees every campaign before one was picked", async () => {
    const answer = await list();

    expect(answer).toEqual({
      status: "on",
      campaigns: expect.arrayContaining(
        [organization.campaignId, organization.otherCampaignId].map((campaignId) => ({
          campaignId,
          channels: [],
          numbers: NOTHING,
          status: null,
        })),
      ),
    });
    await expect(read()).resolves.toBeNull();
  });

  it("reaches no campaign of another organization", async () => {
    const other = await seedOrganization();
    const before = await prisma.sequenceChange.count();

    await expect(
      refusalOf(web(organization.member, "GET", sequencePath(other.campaignId))),
    ).resolves.toEqual(NOT_FOUND);
    await expect(
      refusalOf(pick({ template: "warm", version: 0 }, organization.admin, other.campaignId)),
    ).resolves.toEqual(NOT_FOUND);
    await expect(prisma.sequenceChange.count()).resolves.toBe(before);
  });

  it("is an organization that pays", async () => {
    await endPlan(organization);

    await expect(refusalOf(web(organization.owner, "GET", sequencePath()))).resolves.toEqual(
      UNPAID,
    );
    await expect(
      refusalOf(pick({ template: "warm", version: 0 }, organization.owner)),
    ).resolves.toEqual(UNPAID);
  });
});

describe("picking a sequence (integration)", () => {
  it("makes a draft that every member sees", async () => {
    const draft = await picked({ template: "warm", version: 0 });

    expect(draft).toMatchObject({
      canRedo: false,
      canUndo: false,
      sender: null,
      status: "draft",
      version: 1,
    });
    expect(SequenceStepsSchema.parse(draft.steps).map(({ type }) => type)).toEqual([
      "visit",
      "like",
      "connect",
      "message",
      "email",
    ]);
    await expect(read()).resolves.toEqual(draft);

    const answer = await list();
    expect(answer.status === "on" ? answer.campaigns : []).toContainEqual({
      campaignId: organization.campaignId,
      channels: ["linkedin", "email"],
      numbers: NOTHING,
      status: "draft",
    });
    await expect(
      prisma.sequenceChange.findMany({
        where: { campaignId: organization.campaignId },
        select: { createdById: true, previousId: true },
      }),
    ).resolves.toEqual([{ createdById: organization.admin.id, previousId: null }]);
  });

  it("keeps the old steps when another one is picked, and changes nothing for the same one", async () => {
    await picked({ template: "warm", version: 0 });
    const second = await picked({ template: "blank", version: 1 });

    expect(second).toMatchObject({ canRedo: false, canUndo: true, steps: [], version: 2 });
    await expect(read()).resolves.toEqual(second);

    await expect(picked({ template: "blank", version: 1 })).resolves.toEqual(second);
    await expect(picked({ template: "blank", version: 2 })).resolves.toEqual(second);
    await expect(storedChanges()).resolves.toBe(2);
  });

  it.each([
    ["nothing", null],
    ["the same draft", "emails" as const],
  ])("saves one of two people who saw %s", async (_seen, before) => {
    const version = before === null ? 0 : (await picked({ template: before, version: 0 })).version;
    const winner = await picked({ template: "direct", version });

    await expect(
      refusalOf(pick({ template: "slow", version }, organization.owner)),
    ).resolves.toEqual(CHANGED);

    await expect(read(organization.owner)).resolves.toEqual(winner);
    await expect(storedChanges()).resolves.toBe(version + 1);
  });

  it("refuses a version that never was", async () => {
    await expect(refusalOf(pick({ template: "warm", version: 3 }))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toBeNull();
    await expect(storedChanges()).resolves.toBe(0);
  });

  it("leaves a sequence that was started alone", async () => {
    const { campaignId } = organization;
    await picked({ template: "warm", version: 0 });
    await prisma.campaignSequence.update({
      where: { campaignId },
      data: { senderId: organization.admin.id, status: "running" },
    });
    const running = await read();
    expect(running?.sender?.id).toBe(organization.admin.id);

    for (const template of ["warm", "direct"] as const) {
      await expect(refusalOf(pick({ template, version: 1 }))).resolves.toEqual(STARTED);
    }

    await expect(read()).resolves.toEqual(running);
  });

  it("refuses a sequence that isn't among the ready-made ones", async () => {
    const response = await web(organization.admin, "POST", sequencePath(), {
      template: "spam",
      version: 0,
    });

    expect(response.status).toBe(httpStatus.BAD_REQUEST);
  });
});
