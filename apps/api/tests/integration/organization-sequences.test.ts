import type { SendingAccountKind, SendingAccountStatus, SequenceStatus } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import {
  ChangedSequenceResponseSchema,
  ErrorResponseSchema,
  type SequenceDto,
  SequenceResponseSchema,
  type SequencesDto,
  SequencesResponseSchema,
  type SequenceStep,
  type SequenceSummaryDto,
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
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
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

async function start(
  version: number,
  user: SessionTestUser = organization.admin,
  timeZone = "Europe/Berlin",
): Promise<Response> {
  return web(user, "POST", `${sequencePath()}/start`, { timeZone, version });
}

async function edit(user: SessionTestUser = organization.admin): Promise<Response> {
  return web(user, "POST", `${sequencePath()}/edit`);
}

async function done(
  version: number,
  user: SessionTestUser = organization.admin,
): Promise<Response> {
  return web(user, "POST", `${sequencePath()}/done`, { version });
}

async function switchTo(
  status: SequenceStatus,
  user: SessionTestUser = organization.admin,
): Promise<Response> {
  return web(user, "PUT", `${sequencePath()}/status`, { status });
}

async function connect(
  user: SessionTestUser,
  kind: SendingAccountKind = "linkedin",
  status: SendingAccountStatus = "running",
): Promise<string> {
  const { organizationId } = organization;
  const { id } = await prisma.sendingAccount.create({
    data: {
      attemptedAt: new Date(),
      connectedAt: new Date(),
      kind,
      name: "Roster User",
      organizationId,
      provider: kind,
      providerUserId: `${kind} of ${user.id}`,
      state: crypto.randomUUID(),
      status,
      unipileAccountId: `acc_${crypto.randomUUID()}`,
      userId: user.id,
    },
  });

  return id;
}

async function seedLinkedinLeads(count: number): Promise<void> {
  const { campaignId, organizationId } = organization;
  const { id } = await prisma.product.findUniqueOrThrow({ where: { organizationId } });

  for (let seeded = 0; seeded < count; seeded += 1) {
    await seedLead(
      { campaignId, id, organizationId },
      {
        lead: {
          personKey: `https://linkedin.com/in/${crypto.randomUUID()}`,
          status: "ready",
        },
        signal: null,
      },
    );
  }
}

/** A draft of the steps, which every one of them may be started with. */
async function draftOf(steps: readonly SequenceStep[]): Promise<SequenceDto> {
  const { version } = await picked({ template: "blank", version: 0 });
  return saved(change({ steps: [...steps], version }));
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
const NOT_STARTED = { message: errors.SEQUENCE_NOT_STARTED, status: httpStatus.CONFLICT };
const EDITING = { message: errors.SEQUENCE_EDITING, status: httpStatus.CONFLICT };
const STEP_PASSED = { message: errors.SEQUENCE_STEP_PASSED, status: httpStatus.CONFLICT };
const OTHER_SENDER = { message: errors.SEQUENCE_OTHER_SENDER, status: httpStatus.CONFLICT };
const HAS_PROBLEMS = { message: errors.SEQUENCE_HAS_PROBLEMS, status: httpStatus.CONFLICT };
const NEEDS_ACCOUNTS = {
  message: errors.SEQUENCE_ACCOUNTS_NEEDED,
  status: httpStatus.CONFLICT,
};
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
      await expect(refusalOf(start(1))).resolves.toEqual(NOT_FOUND);
      await expect(refusalOf(switchTo("paused"))).resolves.toEqual(NOT_FOUND);
      await expect(refusalOf(edit())).resolves.toEqual(NOT_FOUND);
      await expect(refusalOf(done(1))).resolves.toEqual(NOT_FOUND);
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
          isEditing: false,
          numbers: NOTHING,
          signedOut: [],
          status: null,
          unavailable: [],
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

    await prisma.sequenceChange.create({
      data: {
        campaignId: other.campaignId,
        sequence: { create: { campaignId: other.campaignId, status: "running" } },
        steps: [],
        template: "blank",
      },
    });
    const theirs = sequencePath(other.campaignId);
    await expect(refusalOf(web(organization.admin, "POST", `${theirs}/edit`))).resolves.toEqual(
      NOT_FOUND,
    );
    await expect(
      refusalOf(web(organization.admin, "POST", `${theirs}/done`, { version: 1 })),
    ).resolves.toEqual(NOT_FOUND);
    await expect(
      prisma.campaignSequence.findUnique({ where: { campaignId: other.campaignId } }),
    ).resolves.toMatchObject({ editingSince: null, status: "running", version: 1 });
  });

  it("is an organization that pays", async () => {
    await endPlan(organization);

    await expect(refusalOf(web(organization.owner, "GET", sequencePath()))).resolves.toEqual(
      UNPAID,
    );
    await expect(
      refusalOf(pick({ template: "warm", version: 0 }, organization.owner)),
    ).resolves.toEqual(UNPAID);
    await expect(refusalOf(start(1, organization.owner))).resolves.toEqual(UNPAID);
    await expect(refusalOf(switchTo("paused", organization.owner))).resolves.toEqual(UNPAID);
    await expect(refusalOf(edit(organization.owner))).resolves.toEqual(UNPAID);
    await expect(refusalOf(done(1, organization.owner))).resolves.toEqual(UNPAID);
  });
});

describe("picking a sequence (integration)", () => {
  it("makes a draft that every member sees", async () => {
    const draft = await picked({ template: "warm", version: 0 });

    expect(draft).toMatchObject({
      canRedo: false,
      canUndo: false,
      isEditing: false,
      passed: [],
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
      isEditing: false,
      numbers: NOTHING,
      signedOut: [],
      status: "draft",
      unavailable: [],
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
    const moveTo = campaignSequence.moveTo.bind(campaignSequence);
    vi.spyOn(campaignSequence, "moveTo").mockImplementationOnce(async (move) => {
      const isMoved = await moveTo(move);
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

describe("starting a sequence (integration)", () => {
  it("runs it from the account of whoever starts it, with the leads there are", async () => {
    await connect(organization.admin);
    await seedLinkedinLeads(2);
    const steps = stepsRightAway("visit", "follow");
    const { version, ...draft } = await draftOf(steps);
    expect(draft).toMatchObject({ newLeads: 2, people: { ends: {}, steps: {} }, signedOut: [] });
    sentJobs.length = 0;

    const running = await saved(start(version));

    expect(running).toMatchObject({
      newLeads: 0,
      people: { ends: {}, steps: { [idAt(steps, 0)]: 2 } },
      sender: { id: organization.admin.id },
      signedOut: [],
      status: "running",
      steps,
      unavailable: [],
    });
    await expect(read()).resolves.toEqual(running);
    expect(sentJobs.map(({ type }) => type)).toContain("sequence.step");
    const { campaignId } = organization;
    await expect(
      prisma.campaignSequence.findUnique({ where: { campaignId }, select: { timeZone: true } }),
    ).resolves.toEqual({ timeZone: "Europe/Berlin" });
  });

  it("refuses steps that changed since, and a second start", async () => {
    await connect(organization.admin);
    const { version } = await draftOf(stepsRightAway("visit"));

    await expect(refusalOf(start(version - 1))).resolves.toEqual(CHANGED);
    const answers = await Promise.all([start(version), start(version)]);
    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.OK,
      httpStatus.CONFLICT,
    ]);
    await expect(refusalOf(start(version))).resolves.toEqual(STARTED);
  });

  it("refuses when somebody changes the steps between the check and the start", async () => {
    await connect(organization.admin);
    const { version } = await draftOf(stepsRightAway("visit"));
    const { campaignSequence } = repositories;
    const begin = campaignSequence.start.bind(campaignSequence);
    vi.spyOn(campaignSequence, "start").mockImplementationOnce(async (sequence) => {
      await saved(change({ steps: stepsRightAway("follow"), version }));
      return begin(sequence);
    });

    await expect(refusalOf(start(version))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toMatchObject({ sender: null, status: "draft" });
  });

  it("refuses when somebody edits it between the check and the start", async () => {
    const { campaignSequence } = repositories;
    await connect(organization.admin);
    const { version } = await draftOf(stepsRightAway("visit"));
    await saved(start(version));
    await saved(switchTo("paused"));
    const begin = campaignSequence.start.bind(campaignSequence);
    vi.spyOn(campaignSequence, "start").mockImplementationOnce(async (sequence) => {
      await saved(edit(organization.owner));
      return begin(sequence);
    });
    await expect(refusalOf(start(version))).resolves.toEqual(EDITING);
    await saved(done(version));

    vi.spyOn(campaignSequence, "start").mockResolvedValueOnce(false);
    await expect(refusalOf(start(version))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toMatchObject({ status: "paused" });
  });

  it("refuses without steps and with steps that have problems", async () => {
    await connect(organization.admin);
    await expect(refusalOf(start(1))).resolves.toEqual(NOT_FOUND);

    await picked({ template: "blank", version: 0 });
    await expect(refusalOf(start(1))).resolves.toEqual(HAS_PROBLEMS);
    await expect(read()).resolves.toMatchObject({ status: "draft" });
  });

  it("starts one with words", async () => {
    await connect(organization.admin, "email");
    await picked({ template: "emails", version: 0 });

    await expect(saved(start(1))).resolves.toMatchObject({ status: "running" });
  });

  it("refuses until the caller's own account is signed in", async () => {
    const { admin, owner } = organization;
    const { version } = await draftOf(stepsRightAway("visit"));
    await connect(owner);
    await connect(admin, "email");
    await expect(refusalOf(start(version))).resolves.toEqual(NEEDS_ACCOUNTS);

    const id = await connect(admin, "linkedin", "disconnected");
    await expect(refusalOf(start(version))).resolves.toEqual(NEEDS_ACCOUNTS);

    await prisma.sendingAccount.update({ where: { id }, data: { status: "running" } });
    await expect(saved(start(version))).resolves.toMatchObject({ status: "running" });
  });

  it("refuses a time zone nobody lives in", async () => {
    const response = await start(1, organization.admin, "Mars/Olympus");
    expect(response.status).toBe(httpStatus.BAD_REQUEST);
  });

  it("stays started when the engine can't take the first steps yet", async () => {
    await connect(organization.admin);
    await seedLinkedinLeads(1);
    const { version } = await draftOf(stepsRightAway("visit"));
    vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.spyOn(repositories.sequenceLead, "enter").mockRejectedValueOnce(new Error("busy"));

    await expect(saved(start(version))).resolves.toMatchObject({
      newLeads: 1,
      status: "running",
    });
  });
});

describe("changing a started sequence (integration)", () => {
  /** Somebody stands on the first of two steps, whose sequence had no steps before. */
  async function startedWithLead(): Promise<SequenceDto> {
    await connect(organization.admin);
    await seedLinkedinLeads(1);
    const { version } = await draftOf(stepsRightAway("visit", "follow"));

    return saved(start(version));
  }

  it("needs somebody to edit it, and then everybody sees that", async () => {
    const running = await startedWithLead();
    const { steps, version } = running;
    const longer = withVisit(steps);
    expect(running).toMatchObject({ canUndo: true, isEditing: false, passed: [] });
    await expect(refusalOf(change({ steps: longer, version }))).resolves.toEqual(STARTED);

    const edited = { ...running, canUndo: false, isEditing: true, passed: [idAt(steps, 0)] };
    await expect(saved(edit())).resolves.toEqual(edited);
    await expect(saved(edit(organization.owner))).resolves.toEqual(edited);
    const changed = await saved(change({ steps: longer, version }, organization.owner));
    expect(changed).toMatchObject({
      isEditing: true,
      passed: [idAt(steps, 0)],
      status: "running",
      steps: longer,
      version: version + 1,
    });
    await expect(read()).resolves.toEqual(changed);
    const answer = await list();
    expect(answer.status === "on" ? answer.campaigns : []).toContainEqual(
      expect.objectContaining({ campaignId: organization.campaignId, isEditing: true }),
    );
    await expect(refusalOf(pick({ template: "warm", version: version + 1 }))).resolves.toEqual(
      STARTED,
    );

    const after = { ...changed, isEditing: false, passed: [] };
    await expect(saved(done(version + 1))).resolves.toEqual(after);
    await expect(saved(done(version + 1, organization.owner))).resolves.toEqual(after);
    await expect(refusalOf(travel("undo", version + 1))).resolves.toEqual(STARTED);
  });

  it("is over only with the steps that were seen, and without problems", async () => {
    const { steps, version } = await startedWithLead();
    await saved(edit());
    const broken = insertStep(steps, { index: steps.length, line: ROOT_LINE }, "comment");
    const next = updateStep(broken.steps, broken.id, { mode: "own", text: "" });
    await saved(change({ steps: next, version }));

    await expect(refusalOf(done(version))).resolves.toEqual(CHANGED);
    await expect(refusalOf(done(version + 1))).resolves.toEqual(HAS_PROBLEMS);
    await expect(read()).resolves.toMatchObject({ isEditing: true, steps: next });

    await saved(travel("undo", version + 1));
    await expect(saved(done(version + 2))).resolves.toMatchObject({ isEditing: false, steps });
  });

  it("stays open when somebody changes the steps right before it is over", async () => {
    const { campaignSequence } = repositories;
    const { steps, version } = await startedWithLead();
    await saved(edit());
    const finish = campaignSequence.finishEditing.bind(campaignSequence);
    vi.spyOn(campaignSequence, "finishEditing").mockImplementationOnce(async (sequence) => {
      await saved(change({ steps: withVisit(steps), version }, organization.owner));
      return finish(sequence);
    });

    await expect(refusalOf(done(version))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toMatchObject({ isEditing: true, version: version + 1 });
  });

  it("is over for two who are done at once, but stays open for who edits again", async () => {
    const { campaignSequence } = repositories;
    const { version } = await startedWithLead();
    const finish = campaignSequence.finishEditing.bind(campaignSequence);
    const doneFirst = (then?: () => Promise<unknown>) =>
      vi.spyOn(campaignSequence, "finishEditing").mockImplementationOnce(async (edited) => {
        await saved(done(version, organization.owner));
        await then?.();
        return finish(edited);
      });

    await saved(edit());
    doneFirst();
    await expect(saved(done(version))).resolves.toMatchObject({ isEditing: false, version });

    await saved(edit());
    doneFirst(async () => saved(edit(organization.owner)));
    await expect(refusalOf(done(version))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toMatchObject({ isEditing: true, version });
  });

  it("says that somebody else is done when a change comes too late", async () => {
    const { campaignSequence } = repositories;
    const { steps, version } = await startedWithLead();
    await saved(edit());
    const longer = withVisit(steps);
    await saved(change({ steps: longer, version }));
    const moveTo = campaignSequence.moveTo.bind(campaignSequence);
    const doneFirst = () =>
      vi.spyOn(campaignSequence, "moveTo").mockImplementationOnce(async (move) => {
        await saved(done(version + 1, organization.owner));
        return moveTo(move);
      });

    doneFirst();
    await expect(
      refusalOf(change({ steps: withVisit(longer), version: version + 1 })),
    ).resolves.toEqual(STARTED);
    await saved(edit());
    doneFirst();
    await expect(refusalOf(travel("undo", version + 1))).resolves.toEqual(STARTED);
    await expect(read()).resolves.toMatchObject({ isEditing: false, steps: longer });
  });

  it("is only for one that was started", async () => {
    await expect(refusalOf(edit())).resolves.toEqual(NOT_FOUND);
    await expect(refusalOf(done(1))).resolves.toEqual(NOT_FOUND);
    const { version } = await draftOf(stepsRightAway("visit"));

    await expect(refusalOf(edit())).resolves.toEqual(NOT_STARTED);
    await expect(refusalOf(done(version))).resolves.toEqual(NOT_STARTED);
    await expect(read()).resolves.toMatchObject({ isEditing: false, status: "draft" });
    expect((await done(0)).status).toBe(httpStatus.BAD_REQUEST);
  });

  it("keeps the steps that leads came to in their place, and changes what they say", async () => {
    const { steps, version } = await startedWithLead();
    const [visit, follow] = [idAt(steps, 0), idAt(steps, 1)];
    await saved(edit());
    const stored = await storedChanges();
    const inFront = insertStep(steps, { index: 0, line: ROOT_LINE }, "like").steps;

    for (const moved of [inFront, steps.toReversed(), steps.slice(1), []]) {
      await expect(refusalOf(change({ steps: moved, version }))).resolves.toEqual(STEP_PASSED);
    }

    await expect(read()).resolves.toMatchObject({ passed: [visit], steps, version });
    await expect(storedChanges()).resolves.toBe(stored);

    const next = updateStep(steps, visit, { wait: waitOf(4) }).filter(({ id }) => id !== follow);
    await expect(saved(change({ steps: next, version }))).resolves.toMatchObject({
      passed: [visit],
      steps: next,
    });
  });

  it("goes back and forth only as far as no step moves that leads came to", async () => {
    const { steps, version } = await startedWithLead();
    await saved(edit());
    await expect(read()).resolves.toMatchObject({ canRedo: false, canUndo: false });
    await expect(refusalOf(travel("undo", version))).resolves.toEqual(STEP_PASSED);

    const longer = withVisit(steps);
    await expect(saved(change({ steps: longer, version }))).resolves.toMatchObject({
      canRedo: false,
      canUndo: true,
    });
    const undone = await saved(travel("undo", version + 1));
    expect(undone).toMatchObject({ canRedo: true, canUndo: false, steps });
    await expect(saved(travel("redo", version + 2))).resolves.toMatchObject({ steps: longer });
  });

  it("doesn't go to a change that somebody else dropped meanwhile", async () => {
    const { sequenceChange } = repositories;
    const { steps, version } = await startedWithLead();
    await saved(edit());
    await saved(change({ steps: withVisit(steps), version }));
    const findSteps = sequenceChange.findSteps.bind(sequenceChange);
    const dropFirst = () =>
      vi.spyOn(sequenceChange, "findSteps").mockImplementationOnce(async (id) => {
        await prisma.sequenceChange.delete({ where: { id } });
        return findSteps(id);
      });
    await expect(read()).resolves.toMatchObject({ canUndo: true });

    dropFirst();
    await expect(refusalOf(travel("undo", version + 1))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toMatchObject({ canUndo: false, version: version + 1 });

    await saved(change({ steps: withVisit(withVisit(steps)), version: version + 1 }));
    dropFirst();
    await expect(read()).resolves.toMatchObject({ canUndo: false });
  });
});

describe("pausing a sequence (integration)", () => {
  async function started(): Promise<SequenceDto> {
    await connect(organization.admin);
    await seedLinkedinLeads(1);
    const { version } = await draftOf(stepsRightAway("visit"));

    return saved(start(version));
  }

  it("holds it for everyone, and Resume goes on where it was", async () => {
    const running = await started();

    const paused = await saved(switchTo("paused", organization.owner));
    expect(paused).toEqual({ ...running, status: "paused" });
    await expect(saved(switchTo("paused"))).resolves.toEqual(paused);
    await expect(read()).resolves.toEqual(paused);

    await expect(saved(switchTo("running"))).resolves.toEqual(running);
  });

  it("goes on for its own sender once their accounts work", async () => {
    await started();
    await saved(switchTo("paused"));
    const ofAdmin = { userId: organization.admin.id };
    await prisma.sendingAccount.updateMany({ where: ofAdmin, data: { status: "disconnected" } });
    await expect(refusalOf(switchTo("running"))).resolves.toEqual(NEEDS_ACCOUNTS);
    await expect(read()).resolves.toMatchObject({ status: "paused" });

    await prisma.sendingAccount.updateMany({ where: ofAdmin, data: { status: "running" } });
    await expect(saved(switchTo("running"))).resolves.toMatchObject({ status: "running" });
  });

  it("goes on for anybody else from their own accounts alone", async () => {
    const { owner } = organization;
    const { sender, version } = await started();
    await saved(switchTo("paused"));
    await expect(refusalOf(switchTo("running", owner))).resolves.toEqual(OTHER_SENDER);
    await expect(refusalOf(start(version, owner))).resolves.toEqual(NEEDS_ACCOUNTS);
    await connect(owner);
    await expect(refusalOf(start(version - 1, owner))).resolves.toEqual(CHANGED);
    await expect(read()).resolves.toMatchObject({ sender, status: "paused" });

    await expect(saved(start(version, owner))).resolves.toMatchObject({
      sender: { id: owner.id },
      status: "running",
    });
    await expect(refusalOf(start(version, owner))).resolves.toEqual(STARTED);
  });

  it("starts for nobody while somebody edits it", async () => {
    const { version } = await started();
    await saved(switchTo("paused"));
    await saved(edit(organization.owner));

    await expect(refusalOf(start(version))).resolves.toEqual(EDITING);
    await expect(read()).resolves.toMatchObject({ isEditing: true, status: "paused" });

    await expect(saved(done(version))).resolves.toMatchObject({
      isEditing: false,
      status: "paused",
    });
  });

  it("belongs to whoever started it right before somebody resumes it", async () => {
    const { campaignSequence } = repositories;
    const { owner } = organization;
    const { version } = await started();
    await connect(owner);
    await saved(switchTo("paused"));
    const resume = campaignSequence.resume.bind(campaignSequence);
    vi.spyOn(campaignSequence, "resume").mockImplementationOnce(async (sequence) => {
      await saved(start(version, owner));
      return resume(sequence);
    });

    await expect(refusalOf(switchTo("running"))).resolves.toEqual(OTHER_SENDER);
    await expect(read()).resolves.toMatchObject({ sender: { id: owner.id }, status: "running" });
  });

  it("is nothing for a sequence that wasn't started or picked", async () => {
    await expect(refusalOf(switchTo("paused"))).resolves.toEqual(NOT_FOUND);
    await draftOf(stepsRightAway("visit"));

    await expect(refusalOf(switchTo("running"))).resolves.toEqual(NOT_STARTED);
    await expect(refusalOf(switchTo("paused"))).resolves.toEqual(NOT_STARTED);
    expect((await switchTo("draft")).status).toBe(httpStatus.BAD_REQUEST);
    await expect(read()).resolves.toMatchObject({ status: "draft" });
  });

  async function summary(): Promise<SequenceSummaryDto | undefined> {
    const answer = await list();
    const campaigns = answer.status === "on" ? answer.campaigns : [];

    return campaigns.find(({ campaignId }) => campaignId === organization.campaignId);
  }

  it("tells the whole team when the sender is signed out, but not when the account is gone", async () => {
    await started();
    await connect(organization.member);
    await expect(summary()).resolves.toMatchObject({ signedOut: [], status: "running" });
    const ofAdmin = { userId: organization.admin.id };

    await prisma.sendingAccount.updateMany({ where: ofAdmin, data: { status: "disconnected" } });
    await expect(read()).resolves.toMatchObject({ signedOut: ["linkedin"], status: "running" });
    await expect(summary()).resolves.toMatchObject({ signedOut: ["linkedin"] });

    await prisma.sendingAccount.deleteMany({ where: ofAdmin });
    await expect(read()).resolves.toMatchObject({ signedOut: [], unavailable: [] });
  });

  it.each(["errored", "degraded", "locked"] as const)(
    "tells the whole team that nothing goes out while the account is %s",
    async (status) => {
      await started();
      await connect(organization.member);
      const where = { userId: organization.admin.id };
      await prisma.sendingAccount.updateMany({ where, data: { status } });
      const held = { signedOut: [], status: "running", unavailable: ["linkedin"] };

      await expect(read()).resolves.toMatchObject(held);
      await expect(summary()).resolves.toMatchObject(held);

      await prisma.sendingAccount.updateMany({ where, data: { status: "running" } });
      await expect(read()).resolves.toMatchObject({ unavailable: [] });
    },
  );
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
