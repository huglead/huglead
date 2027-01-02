import { e2e, httpStatus, time } from "@huglead/shared/constants";
import type { RunLeadStepE2eBody, SeedSequenceE2eBody } from "@huglead/shared/validators";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addStep, waitOf } from "../helpers/sequence-steps.js";
import { sessionFor } from "../helpers/session-client.js";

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
const { prisma } = await import("@huglead/db");
const {
  actsOn,
  bringLead,
  closeSequenceWorld,
  openSequenceWorld,
  seedCampaign,
  startSequence,
  switchSequence,
} = await import("../helpers/sequence-world.js");
const { seedPaidOrganization } = await import("../helpers/organization-roster.js");

type SequenceWorld = Awaited<ReturnType<typeof openSequenceWorld>>;

let world: SequenceWorld;

async function seed(
  segment: "sequence-leads" | "sequence-step",
  body: RunLeadStepE2eBody | SeedSequenceE2eBody,
): Promise<number> {
  const { organizationId, owner } = world.organization;
  mockGetSession.mockResolvedValue(sessionFor(owner));
  const response = await app.request(`/api/e2e/organizations/${organizationId}/${segment}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      [e2e.ORGANIZATION_FIXTURE_ACCESS_HEADER]: e2e.ORGANIZATION_FIXTURE_ACCESS_VALUE,
    },
    body: JSON.stringify(body),
  });

  return response.status;
}

beforeEach(async () => {
  world = await openSequenceWorld();
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("PUT /api/e2e/organizations/:organizationId/sequence-leads (integration)", () => {
  it("finds two people on LinkedIn for the campaign, who come into its sequence", async () => {
    const { campaignId, organizationId } = world.campaign;

    expect(await seed("sequence-leads", { campaignId })).toBe(httpStatus.OK);

    await startSequence(world, addStep([], "visit").steps);
    const leads = await prisma.lead.findMany({
      where: { organizationId },
      include: { sequence: true, topSignal: true },
    });
    expect(leads).toMatchObject(
      Array.from({ length: 2 }, () => ({
        campaignId,
        sequence: { campaignId },
        status: "ready",
        topSignal: { source: "linkedin" },
      })),
    );
  });

  it("answers 404 for the campaign of another organization", async () => {
    const { campaignId } = await seedCampaign(await seedPaidOrganization());

    expect(await seed("sequence-leads", { campaignId })).toBe(httpStatus.NOT_FOUND);
    await expect(prisma.lead.count({ where: { campaignId } })).resolves.toBe(0);
  });
});

describe("PUT /api/e2e/organizations/:organizationId/sequence-step (integration)", () => {
  it("lets one step after another happen now, without the time between them", async () => {
    const to = await bringLead(world);
    const visit = addStep([], "visit", { wait: waitOf(1) });
    await startSequence(world, addStep(visit.steps, "follow", { wait: waitOf(3) }).steps);
    const before = Date.now();

    expect(await seed("sequence-step", { leadId: to.lead.id })).toBe(httpStatus.OK);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
    expect(await seed("sequence-step", { leadId: to.lead.id })).toBe(httpStatus.OK);

    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
    expect(Date.now() - before).toBeLessThan(time.ONE_MINUTE);
    expect(await seed("sequence-step", { leadId: to.lead.id }), "nothing is left").toBe(
      httpStatus.NOT_FOUND,
    );
  });

  it("answers 404 while the sequence is paused, and for a lead nobody knows", async () => {
    const to = await bringLead(world);
    await startSequence(world, addStep([], "visit", { wait: waitOf(1) }).steps);
    await switchSequence(world, "paused");

    expect(await seed("sequence-step", { leadId: to.lead.id })).toBe(httpStatus.NOT_FOUND);
    expect(await seed("sequence-step", { leadId: randomUUID() })).toBe(httpStatus.NOT_FOUND);
    expect(actsOn(world, to.person)).toEqual([]);
  });
});
