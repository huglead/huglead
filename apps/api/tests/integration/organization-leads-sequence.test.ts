import { httpStatus, time } from "@huglead/shared/constants";
import {
  type LeadDetailsDto,
  type LeadListDto,
  LeadListResponseSchema,
  LeadResponseSchema,
  SendingResponseSchema,
} from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { seedTemplates } from "../helpers/engine-leads.js";
import { routeFetch } from "../helpers/fetch-routes.js";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import { PeopleViewer } from "../helpers/sequence-people.js";
import { addStep, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  openTextWorld,
  runSteps,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  acceptInvitation,
  bringLead,
  closeSequenceWorld,
  SEQUENCE_FLAGS,
  setAccountStatus,
  startSequence,
  switchSequence,
} from "../helpers/sequence-world.js";
import { sessionClient } from "../helpers/session-client.js";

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

const web = sessionClient(app, mockGetSession);
const LATER = addStep([], "visit", { wait: waitOf(2) }).steps;

let world: TextWorld;
let viewer: PeopleViewer;

function turnOff(): void {
  env.FEATURE_FLAGS_ON = ["send-from-huglead"];
}

async function listLeads(query = ""): Promise<LeadListDto> {
  const response = await viewer.request(`/leads?${query}`);
  expect(response.status).toBe(httpStatus.OK);

  return LeadListResponseSchema.parse(await response.json()).data;
}

async function countWaiting(): Promise<unknown> {
  const body: unknown = await (await viewer.request("/leads/count")).json();
  return body;
}

async function readLead({ lead }: Pick<LinkedinLead, "lead">): Promise<LeadDetailsDto> {
  const response = await viewer.request(`/leads/${lead.id}`);
  expect(response.status).toBe(httpStatus.OK);

  return LeadResponseSchema.parse(await response.json()).data;
}

function sumOf(counts: LeadListDto["counts"]): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

beforeEach(async () => {
  world = await openTextWorld();
  viewer = new PeopleViewer(web, world);
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("leads that no sequence has to do with (integration)", () => {
  const asked: unknown[] = [];

  beforeEach(() => {
    asked.length = 0;
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = "phc_test";
    routeFetch("https://eu.i.posthog.com/flags?v=2", async (request) => {
      asked.push(await request.json());
      return Response.json({ flags: {} });
    });
  });

  afterEach(() => {
    env.POSTHOG_KEY = undefined;
  });

  it.each<[string, string, string, object?]>([
    ["listed", "?q=robin", "GET"],
    ["counted", "/count", "GET"],
    ["read", "/LEAD", "GET"],
    ["opened", "/LEAD/opened", "POST", {}],
    ["edited", "/LEAD/contact", "PATCH", { position: "CFO" }],
    ["given another status", "/LEAD/status", "PUT", { status: "contacted" }],
    ["rejected", "/LEAD/rejection", "PUT", { reason: null }],
  ])("are %s without a question about the flags", async (_what, path, method, body) => {
    const { lead } = await bringLead(world);
    const response = await viewer.request(`/leads${path.replace("LEAD", lead.id)}`, method, body);

    expect(response.status).toBe(httpStatus.OK);
    expect(asked).toEqual([]);
  });

  it("leave GET /sending without one, too", async () => {
    env.FEATURE_FLAGS_ON = ["send-from-huglead"];
    await bringLead(world);

    expect((await viewer.request("/sending")).status).toBe(httpStatus.OK);
    expect(asked).toEqual([]);
  });

  it("are read without one also where other leads are in a sequence", async () => {
    env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;
    await bringLead(world);
    await startSequence(world, LATER);
    const outside = await bringLead(world, { status: "contacted" });
    env.FEATURE_FLAGS_ON = [];

    await expect(readLead(outside)).resolves.toMatchObject({ sequence: null });
    expect(asked).toEqual([]);
  });
}, 60_000);

describe("the leads of a sequence while PostHog is away (integration)", () => {
  afterEach(() => {
    env.POSTHOG_KEY = undefined;
  });

  it("are listed without the sequence, and PostHog is asked once a minute at most", async () => {
    await bringLead(world);
    await startSequence(world, LATER);
    let asked = 0;
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = "phc_test";
    routeFetch("https://eu.i.posthog.com/flags?v=2", async () => {
      asked += 1;
      return Response.json({}, { status: httpStatus.SERVICE_UNAVAILABLE });
    });

    for (const [passedMs, times] of [
      [0, 1],
      [time.ONE_MINUTE - 1, 1],
      [1, 2],
    ] as const) {
      vi.setSystemTime(Date.now() + passedMs);
      await expect(listLeads()).resolves.not.toHaveProperty("inSequence");
      await settleBackgroundWork();
      expect(asked).toBe(times);
    }
  });
}, 60_000);

describe("the list of leads next to a sequence (integration)", () => {
  async function bringEveryKind(): Promise<Record<"alone" | "done" | "on" | "written", string>> {
    const done = await bringLead(world);
    await runSteps(world, LATER);
    await prisma.sequenceLead.update({
      where: { leadId: done.lead.id },
      data: { endedAt: new Date(), endLine: "root", outcome: "done", stepId: null },
    });
    const [on, written] = [await bringLead(world), await bringLead(world)];
    await world.clock.runCron();
    await prisma.lead.update({ where: { id: written.lead.id }, data: { status: "contacted" } });
    await prisma.lead.update({ where: { id: on.lead.id }, data: { messages: {} } });
    const alone = await bringLead(world);

    return {
      alone: alone.lead.id,
      done: done.lead.id,
      on: on.lead.id,
      written: written.lead.id,
    };
  }

  it("sets those on a step apart, so that every lead is counted once", async () => {
    const ids = await bringEveryKind();
    const list = await listLeads();

    expect(list.counts).toMatchObject({ contacted: 0, ready: 2 });
    expect(list.inSequence).toEqual({ count: 2, matching: 2 });
    expect(list.total).toBe(4);
    expect(sumOf(list.counts) + (list.inSequence?.count ?? 0)).toBe(4);
    expect(
      Object.fromEntries(list.leads.map(({ id, isInSequence }) => [id, isInSequence])),
    ).toEqual({ [ids.alone]: false, [ids.done]: false, [ids.on]: true, [ids.written]: true });
    await expect(countWaiting()).resolves.toMatchObject({ data: { count: 2 } });
  });

  it("misses no message of those on a step, as the sequence writes its own", async () => {
    const ids = await bringEveryKind();
    const style = { mode: "template", text: "How does {company} handle late payers?" };
    const admin = new PeopleViewer(web, world, world.organization.admin);
    const saved = await admin.request("/messages", "PUT", style);
    expect(saved.status).toBe(httpStatus.OK);
    const { leads } = await listLeads();

    expect(Object.fromEntries(leads.map(({ id, lacksMessage }) => [id, lacksMessage]))).toEqual({
      [ids.alone]: true,
      [ids.done]: true,
      [ids.on]: false,
      [ids.written]: false,
    });
  });

  it("filters by them, also together with another status and a search", async () => {
    const ids = await bringEveryKind();
    const found = async (query: string) =>
      (await listLeads(query)).leads.map(({ id }) => id).toSorted();

    await expect(found("status=in_sequence")).resolves.toEqual([ids.on, ids.written].toSorted());
    await expect(found("status=ready")).resolves.toEqual([ids.alone, ids.done].toSorted());
    await expect(found("status=ready,in_sequence&sort=status")).resolves.toHaveLength(4);
    await expect(listLeads("q=nobody")).resolves.toMatchObject({
      inSequence: { count: 2, matching: 0 },
      total: 0,
    });
  });

  it("knows nothing of them while the flag is off", async () => {
    const ids = await bringEveryKind();
    turnOff();
    const list = await listLeads();

    expect(list.counts).toMatchObject({ contacted: 1, ready: 3 });
    expect(list).not.toHaveProperty("inSequence");
    expect(list.leads.filter((lead) => "isInSequence" in lead)).toEqual([]);
    expect(list.leads.map(({ id }) => id).toSorted()).toEqual(Object.values(ids).toSorted());
    await expect(listLeads("status=in_sequence")).resolves.toMatchObject({ leads: [], total: 0 });
    await expect(countWaiting()).resolves.toMatchObject({ data: { count: 3 } });
  });
}, 60_000);

describe("a lead in a sequence (integration)", () => {
  it("says which step they are on and when it comes", async () => {
    const to = await bringLead(world);
    const startedAt = Date.now();
    await startSequence(world, LATER);

    await expect(readLead(to)).resolves.toMatchObject({
      sequence: {
        campaignId: world.campaign.campaignId,
        isRunning: true,
        turn: {
          at: new Date(startedAt + 2 * time.ONE_DAY).toISOString(),
          heldBy: null,
          isAsked: false,
          type: "visit",
        },
      },
    });
  });

  it.each([
    ["paused", async () => switchSequence(world, "paused")],
    ["signed_out", async () => setAccountStatus(world, "disconnected")],
    ["unavailable", async () => setAccountStatus(world, "locked")],
    [
      "editing",
      async () =>
        prisma.campaignSequence.update({
          where: { campaignId: world.campaign.campaignId },
          data: { editingSince: new Date() },
        }),
    ],
  ] as const)("says that it is %s instead of the time", async (heldBy, hold) => {
    const to = await bringLead(world);
    await startSequence(world, LATER);
    await hold();

    await expect(readLead(to)).resolves.toMatchObject({ sequence: { turn: { heldBy } } });
  });

  it("keeps the step of a paused sequence whose sender is gone", async () => {
    const to = await bringLead(world);
    await startSequence(world, LATER);
    await switchSequence(world, "paused");
    const { campaignId } = world.campaign;
    await prisma.campaignSequence.update({ where: { campaignId }, data: { senderId: null } });

    await expect(readLead(to)).resolves.toMatchObject({
      sequence: { isRunning: true, turn: { heldBy: "paused", type: "visit" } },
    });
  });

  it("waits for an answer once it was sent", async () => {
    const to = await bringLead(world);
    await runSteps(world, stepsRightAway("connect"));

    await expect(readLead(to)).resolves.toMatchObject({
      sequence: { isRunning: true, turn: { heldBy: null, isAsked: true, type: "connect" } },
    });
  });

  it("is over, never was, or isn't known while the flag is off", async () => {
    const [to, other] = [await bringLead(world), await bringLead(world, { status: "contacted" })];
    await startSequence(world, LATER);
    await viewer.press(to, true);

    await expect(readLead(to)).resolves.toMatchObject({
      sequence: { campaignId: world.campaign.campaignId, isRunning: false, turn: null },
    });
    await expect(readLead(other)).resolves.toMatchObject({ sequence: null });
    turnOff();
    await expect(readLead(to)).resolves.not.toHaveProperty("sequence");
  });

  it("has nothing to say of a step that isn't planned yet", async () => {
    const to = await bringLead(world);
    await startSequence(world, LATER);
    await prisma.leadStep.deleteMany({ where: { leadId: to.lead.id } });

    await expect(readLead(to)).resolves.toMatchObject({
      sequence: { isRunning: true, turn: null },
    });
  });

  it("is opened without a draft, which the sequence has no use for", async () => {
    const to = await bringLead(world);
    await prisma.lead.update({ where: { id: to.lead.id }, data: { messages: {} } });
    const { campaignId, organizationId, productId: id } = to.lead;
    await seedTemplates({ campaignId, id, organizationId });
    await startSequence(world, LATER);
    sentJobs.length = 0;
    const open = async () => viewer.request(`/leads/${to.lead.id}/opened`, "POST", {});
    const drafts = () => sentJobs.filter(({ type }) => type === "lead.draft");

    expect((await open()).status).toBe(httpStatus.OK);
    expect(drafts()).toEqual([]);

    turnOff();
    expect((await open()).status).toBe(httpStatus.OK);
    expect(drafts()).toHaveLength(1);
  });

  it("isn't among those who accepted, as the sequence writes to them by itself", async () => {
    const steps = stepsRightAway("connect");
    const to = await bringTextLead(world, { distance: "SECOND_DEGREE" });
    const sender = new PeopleViewer(web, world, world.organization.admin);
    const accepted = async () => {
      const response = await sender.request("/sending");
      const { data } = SendingResponseSchema.parse(await response.json());
      return data.status === "on" ? data.accepted : null;
    };
    await runSteps(world, addStep(steps, "visit", { wait: waitOf(2) }).steps);
    await acceptInvitation(world, to);
    await expect(accepted()).resolves.toEqual([]);

    turnOff();
    await expect(accepted()).resolves.toMatchObject([{ leadId: to.lead.id }]);
    env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;
    await sender.press(to, true);
    await expect(accepted()).resolves.toMatchObject([{ leadId: to.lead.id }]);
  });
}, 60_000);
