import { errors, httpStatus } from "@huglead/shared/constants";
import {
  ChangedSequenceResponseSchema,
  ErrorResponseSchema,
  type SequenceDto,
  SequenceResponseSchema,
  type SequencesDto,
  SequencesResponseSchema,
  type SequenceStep,
} from "@huglead/shared/dtos";
import {
  insertStep,
  ROOT_LINE,
  SequenceStepsSchema,
  templateSteps,
  updateStep,
} from "@huglead/shared/sequence";
import type { ChangeSequenceBody, PickSequenceBody } from "@huglead/shared/validators";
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
const { prisma, repositories } = await import("@huglead/db");
const { addCampaign, createProduct } = await import("../helpers/campaign-product.js");
const { seedLead } = await import("../helpers/engine-leads.js");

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

  return ChangedSequenceResponseSchema.parse(await response.json()).data;
}

async function change(
  body: ChangeSequenceBody,
  user: SessionTestUser = organization.admin,
): Promise<Response> {
  return web(user, "PUT", `${sequencePath()}/steps`, body);
}

async function travel(
  way: "redo" | "undo",
  version: number,
  user: SessionTestUser = organization.admin,
): Promise<Response> {
  return web(user, "POST", `${sequencePath()}/${way}`, { version });
}

async function saved(request: Promise<Response>): Promise<SequenceDto> {
  const response = await request;
  expect(response.status).toBe(httpStatus.OK);

  return ChangedSequenceResponseSchema.parse(await response.json()).data;
}

function withVisit(steps: readonly SequenceStep[]): SequenceStep[] {
  return insertStep(steps, { index: steps.length, line: ROOT_LINE }, "visit").steps;
}

async function startSequence(): Promise<void> {
  await prisma.campaignSequence.update({
    where: { campaignId: organization.campaignId },
    data: { status: "running" },
  });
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

describe("changing the steps (integration)", () => {
  it("saves them for the whole team, and goes back and forth between the changes", async () => {
    const draft = await picked({ template: "emails", version: 0 });
    const longer = withVisit(draft.steps);
    const first = await saved(change({ steps: longer, version: 1 }));

    expect(first).toEqual({ ...draft, canUndo: true, steps: longer, version: 2 });
    await expect(read()).resolves.toEqual(first);

    const undone = await saved(travel("undo", 2, organization.owner));
    expect(undone).toEqual({ ...draft, canRedo: true, version: 3 });
    await expect(read()).resolves.toEqual(undone);

    await expect(saved(travel("redo", 3))).resolves.toEqual({ ...first, version: 4 });
  });

  it("changes nothing when there is nothing to undo or to redo", async () => {
    const draft = await picked({ template: "emails", version: 0 });

    await expect(saved(travel("undo", 1))).resolves.toEqual(draft);
    await expect(saved(travel("redo", 1))).resolves.toEqual(draft);
  });

  it("drops what could be redone after another change", async () => {
    const { steps } = await picked({ template: "emails", version: 0 });
    await saved(change({ steps: withVisit(steps), version: 1 }));
    await saved(change({ steps: withVisit(withVisit(steps)), version: 2 }));
    await saved(travel("undo", 3));
    await saved(travel("undo", 4));

    const other = await saved(change({ steps: [], version: 5 }));
    await settleBackgroundWork();

    expect(other).toMatchObject({ canRedo: false, canUndo: true, steps: [], version: 6 });
    await expect(storedChanges()).resolves.toBe(2);
    await expect(saved(travel("undo", 6))).resolves.toMatchObject({ canUndo: false, steps });
  });

  it("goes back a hundred changes", async () => {
    const { campaignId } = organization;
    const [first = "", ...ids] = Array.from({ length: 101 }, () => crypto.randomUUID());
    const steps = templateSteps("emails");
    const rows = [first, ...ids].map((id, index, all) => ({
      campaignId,
      id,
      previousId: all[index - 1] ?? null,
      steps,
      template: "emails" as const,
    }));

    for (const row of rows) {
      await prisma.sequenceChange.create({ data: row });
    }

    await prisma.campaignSequence.create({ data: { campaignId, changeId: ids.at(-1) ?? "" } });
    await saved(change({ steps: [], version: 1 }));
    await settleBackgroundWork();

    const kept = await prisma.sequenceChange.findMany({ where: { campaignId } });
    expect(kept).toHaveLength(101);
    expect(kept.filter(({ previousId }) => previousId === null).map(({ id }) => id)).toEqual([
      ids[0],
    ]);
  });

  it("saves one of two people who saw the same steps", async () => {
    const { steps } = await picked({ template: "emails", version: 0 });
    const winner = await saved(change({ steps: withVisit(steps), version: 1 }));

    for (const late of [
      change({ steps: [], version: 1 }, organization.owner),
      travel("undo", 1, organization.owner),
      travel("redo", 1, organization.owner),
    ]) {
      await expect(refusalOf(late)).resolves.toEqual(CHANGED);
    }

    await expect(read(organization.owner)).resolves.toEqual(winner);
    await expect(storedChanges()).resolves.toBe(2);
  });

  it("takes one of two changes that arrive together", async () => {
    const { steps } = await picked({ template: "emails", version: 0 });
    const answers = await Promise.all(
      [withVisit(steps), []].map((next) => change({ steps: next, version: 1 })),
    );

    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.OK,
      httpStatus.CONFLICT,
    ]);
    await expect(read()).resolves.toMatchObject({ version: 2 });
    await settleBackgroundWork();
    await expect(storedChanges()).resolves.toBe(2);
  });

  it("takes one of two steps back that arrive together", async () => {
    const { steps } = await picked({ template: "emails", version: 0 });
    await saved(change({ steps: withVisit(steps), version: 1 }));
    await saved(change({ steps: [], version: 2 }));

    const answers = await Promise.all([travel("undo", 3), travel("undo", 3)]);

    expect(answers.map(({ status }) => status)).toContain(httpStatus.OK);
    await expect(read()).resolves.toMatchObject({ canRedo: true, canUndo: true, version: 4 });
  });

  it("finds nothing once the campaign is deleted during a save", async () => {
    const { campaignSequence } = repositories;
    const { steps } = await picked({ template: "emails", version: 0 });
    const moveDraft = campaignSequence.moveDraft.bind(campaignSequence);
    vi.spyOn(campaignSequence, "moveDraft").mockImplementationOnce(async (move) => {
      const isMoved = await moveDraft(move);
      await prisma.campaign.delete({ where: { id: move.campaignId } });

      return isMoved;
    });

    await expect(refusalOf(change({ steps: withVisit(steps), version: 1 }))).resolves.toEqual(
      NOT_FOUND,
    );
  });

  it("leaves a sequence that was started, and one that nobody picked, alone", async () => {
    for (const request of [
      change({ steps: [], version: 1 }),
      travel("undo", 1),
      travel("redo", 1),
    ]) {
      await expect(refusalOf(request)).resolves.toEqual(NOT_FOUND);
    }

    const { steps } = await picked({ template: "emails", version: 0 });
    await startSequence();

    for (const request of [
      change({ steps: [], version: 1 }),
      travel("undo", 1),
      travel("redo", 1),
    ]) {
      await expect(refusalOf(request)).resolves.toEqual(STARTED);
    }

    await expect(read()).resolves.toMatchObject({ status: "running", steps, version: 1 });
  });

  it("refuses steps that can't stand where they are", async () => {
    await picked({ template: "blank", version: 0 });
    const [email, followUp] = templateSteps("emails");

    if (email === undefined || followUp === undefined) {
      throw new Error("Three emails are two steps at least");
    }

    for (const steps of [[followUp], [email, email]]) {
      const response = await change({ steps, version: 1 });
      expect(response.status).toBe(httpStatus.BAD_REQUEST);
    }

    await expect(read()).resolves.toMatchObject({ steps: [], version: 1 });
  });

  it("takes as much HTML as every email of a long sequence may have", async () => {
    const { steps } = await picked({ template: "emails", version: 0 });
    const html = "x".repeat(50_000);
    const long = [...steps, ...templateSteps("emails"), ...templateSteps("emails")].reduce(
      (all, { id }) => updateStep(all, id, { html }),
      [...steps, ...templateSteps("emails"), ...templateSteps("emails")],
    );

    await expect(saved(change({ steps: long, version: 1 }))).resolves.toMatchObject({
      steps: long,
    });
  });
});

describe("what texts are filled in with (integration)", () => {
  it("is nobody's details but the sender's before there are ready leads", async () => {
    const { leads } = await picked({ template: "emails", version: 0 });
    const nothing = { company: null, first_name: null, job_title: null, last_name: null };

    expect(leads).toEqual({
      best: null,
      checkedLeads: 0,
      knownFor: { company: 0, first_name: 0, job_title: 0, last_name: 0, sender_name: 0 },
      longest: { ...nothing, sender_name: "Roster User" },
      senderName: "Roster User",
    });
  });

  it("is what the ready leads of the campaign have, the best one first", async () => {
    const { campaignId, organizationId } = organization;
    const { id: productId } = await prisma.product.findUniqueOrThrow({ where: { organizationId } });
    const seed = (name: string, employer: string | null, topScore: number, status = "ready") =>
      seedLead(
        { campaignId, id: productId, organizationId },
        {
          lead: { status: status === "ready" ? "ready" : "won", topScore },
          person: {
            company: employer,
            name,
            profileUrl: `https://linkedin.com/in/${crypto.randomUUID()}`,
          },
          signal: null,
        },
      );
    await seed("Bo Li", null, 90);
    await seed("Alexandra Winterbottom", "Orbit", 70);
    await seed("Maximiliana Oberhausen", "Somewhere Else", 99, "won");

    const { leads } = await picked({ template: "emails", version: 0 });

    expect(leads).toMatchObject({
      best: { company: null, first_name: "Bo", last_name: "Li", sender_name: "Roster User" },
      checkedLeads: 2,
      knownFor: { company: 1, first_name: 2, last_name: 2, sender_name: 2 },
      longest: { company: "Orbit", first_name: "Alexandra", last_name: "Winterbottom" },
    });
  });
});
