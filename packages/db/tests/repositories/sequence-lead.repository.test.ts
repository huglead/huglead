import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { LeadConnectionRepository } from "../../src/repositories/lead-connection.repository.js";
import type { RunningSteps } from "../../src/repositories/running-sequence.js";
import {
  SequenceLeadRepository,
  type SequencePosition,
} from "../../src/repositories/sequence-lead.repository.js";
import {
  minutesFromNow,
  NOW,
  seedAtStep,
  seedMessageTo,
  seedReady,
  seedRunning,
} from "../helpers/running-sequence.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";
import { EMAIL_WITH_MESSAGE, VISIT } from "../helpers/sequence-fixtures.js";

const d1 = useScratchPrisma();

const FIRST: SequencePosition = { endLine: null, outcome: null, stepId: VISIT.id };
const END: SequencePosition = { endLine: "root", outcome: "done", stepId: null };

let sequence: RunningSteps;

function leads(): SequenceLeadRepository {
  return new SequenceLeadRepository(d1.client);
}

async function changeSequence(data: Prisma.CampaignSequenceUncheckedUpdateInput): Promise<void> {
  await d1.client.campaignSequence.update({ where: { campaignId: "p_1" }, data });
}

async function places(): Promise<Record<string, string | null>> {
  const rows = await d1.client.sequenceLead.findMany({ orderBy: { leadId: "asc" } });
  return Object.fromEntries(rows.map(({ leadId, stepId }) => [leadId, stepId]));
}

beforeEach(async () => {
  sequence = await seedRunning(d1.client, "1");
});

describe("who comes into a sequence", () => {
  it("lets in every ready lead of the campaign that nobody wrote to, once", async () => {
    await seedReady(d1.client, "plain");
    await seedReady(d1.client, "first_campaign", { campaignId: null });
    await seedReady(d1.client, "failed");
    await seedMessageTo(d1.client, "failed", { state: "failed" });

    await d1.client.campaign.create({
      data: { id: "other", name: "Other", organizationId: "o_1", productId: "p_1" },
    });
    await seedReady(d1.client, "elsewhere", { campaignId: "other" });
    await seedReady(d1.client, "new", { status: "new" });
    await seedReady(d1.client, "marked", { sentChannel: "email" });
    await seedReady(d1.client, "approached", { approachedAt: NOW });
    await seedReady(d1.client, "written");
    await seedMessageTo(d1.client, "written", { state: "unchecked" });

    await expect(leads().countNew("p_1")).resolves.toBe(3);
    await leads().enter(sequence, FIRST, NOW);
    await leads().enter(sequence, END, minutesFromNow(5));

    await expect(places()).resolves.toEqual({
      failed: VISIT.id,
      first_campaign: VISIT.id,
      plain: VISIT.id,
    });
    await expect(leads().countNew("p_1")).resolves.toBe(0);
  });

  it("lets in who was connected before, however often their profile was read, and nobody who accepted", async () => {
    const connections = new LeadConnectionRepository(d1.client);

    for (const [leadId, acceptedAt] of [
      ["accepted", NOW],
      ["connected", null],
    ] as const) {
      await seedReady(d1.client, leadId);
      const read = {
        address: `https://linkedin.com/in/${leadId}`,
        id: `c_${leadId}`,
        leadId,
        organizationId: "o_1",
        readAt: NOW,
        sendingAccountId: "a_1",
      };
      await connections.claimRead(read, null);
      await connections.saveFound(read, { acceptedAt, personId: leadId, relation: "connected" });
      await connections.claimRead({ ...read, readAt: minutesFromNow(1500) }, read);
    }

    await expect(leads().countNew("p_1")).resolves.toBe(1);
    await leads().enter(sequence, FIRST, NOW);
    await expect(places()).resolves.toEqual({ connected: VISIT.id });
  });

  it.each<[string, Prisma.CampaignSequenceUncheckedUpdateInput]>([
    ["is paused", { status: "paused" }],
    ["is being edited", { editingSince: NOW }],
  ])("lets nobody in and moves nobody while the sequence %s", async (_state, data) => {
    await seedAtStep(d1.client, "l_1");
    await seedReady(d1.client, "l_2");
    await changeSequence(data);

    await leads().enter(sequence, FIRST, NOW);
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "l_1" }]);

    await expect(places()).resolves.toEqual({ l_1: VISIT.id });
  });
});

describe("moving on", () => {
  it("moves a lead only from the step it is on, with the steps it was planned with", async () => {
    await seedAtStep(d1.client, "l_1");
    const next = { ...FIRST, from: VISIT.id, leadId: "l_1", stepId: EMAIL_WITH_MESSAGE.id };

    await leads().move({ ...sequence, changeId: "older" }, [next]);
    await expect(places()).resolves.toEqual({ l_1: VISIT.id });

    await leads().move(sequence, [next, { ...next, leadId: "gone" }]);
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "l_1" }]);
    await expect(places()).resolves.toEqual({ l_1: EMAIL_WITH_MESSAGE.id });
    await expect(leads().listWithoutStep({ campaignId: "p_1", limit: 5 })).resolves.toEqual([
      { leadId: "l_1", stepId: EMAIL_WITH_MESSAGE.id },
    ]);

    await leads().move(sequence, [{ ...END, from: EMAIL_WITH_MESSAGE.id, leadId: "l_1" }]);
    await expect(d1.client.sequenceLead.findFirst()).resolves.toMatchObject(END);
    await expect(leads().listWithoutStep({ campaignId: "p_1", limit: 5 })).resolves.toEqual([]);
  });

  it("stops who is hidden, rejected, won, or replied where no reply is expected", async () => {
    const statuses = ["ready", "contacted", "hidden", "rejected", "won", "replied", "meeting"];

    for (const status of statuses) {
      await seedAtStep(d1.client, status);
      await d1.client.$executeRaw`UPDATE "lead" SET "status" = ${status} WHERE "id" = ${status}`;
    }

    await seedAtStep(d1.client, "thanked", { stepId: EMAIL_WITH_MESSAGE.id, type: "email" });
    await d1.client.lead.update({ where: { id: "thanked" }, data: { status: "replied" } });
    await leads().stop({ behindReply: [EMAIL_WITH_MESSAGE.id], campaignId: "p_1" });

    const rows = await d1.client.sequenceLead.findMany({ orderBy: { leadId: "asc" } });
    expect(rows.map(({ leadId, outcome, stepId }) => [leadId, stepId !== null, outcome])).toEqual([
      ["contacted", true, null],
      ["hidden", false, "stopped"],
      ["meeting", false, "replied"],
      ["ready", true, null],
      ["rejected", false, "stopped"],
      ["replied", false, "replied"],
      ["thanked", true, null],
      ["won", false, "stopped"],
    ]);
  });

  it("counts who is on each step and at each end", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2");
    await seedAtStep(d1.client, "l_3");
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "l_3" }]);

    const people = await leads().countPeople("p_1");

    expect(people).toHaveLength(2);
    expect(people).toEqual(
      expect.arrayContaining([
        { count: 2, endLine: null, stepId: VISIT.id },
        { count: 1, endLine: "root", stepId: null },
      ]),
    );
  });

  it("goes with its lead", async () => {
    await seedAtStep(d1.client, "l_1");
    await d1.client.lead.delete({ where: { id: "l_1" } });

    await expect(d1.client.sequenceLead.count()).resolves.toBe(0);
    await expect(d1.client.leadStep.count()).resolves.toBe(0);
  });
});
