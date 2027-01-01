import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { LeadConnectionRepository } from "../../src/repositories/lead-connection.repository.js";
import type { RunningSteps } from "../../src/repositories/running-sequence.js";
import {
  type SequenceEnding,
  SequenceLeadRepository,
  type SequencePosition,
} from "../../src/repositories/sequence-lead.repository.js";
import { seedOrganization, seedPerson, seedUser } from "../helpers/d1-fixtures.js";
import {
  minutesFromNow,
  NOW,
  seedAccount,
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
const LAST: SequenceEnding = { endLine: "root", endedAt: minutesFromNow(7) };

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
    await expect(d1.client.sequenceLead.findFirst()).resolves.toMatchObject({ endedAt: null });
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

  it("is through at once without a step", async () => {
    await seedReady(d1.client, "l_1");
    await leads().enter(sequence, END, NOW);

    await expect(d1.client.sequenceLead.findFirst()).resolves.toMatchObject({
      ...END,
      endedAt: NOW,
    });
  });

  it.each<[string, Prisma.CampaignSequenceUncheckedUpdateInput]>([
    ["is paused", { status: "paused" }],
    ["is being edited", { editingSince: NOW }],
  ])("lets nobody in and moves nobody while the sequence %s", async (_state, data) => {
    await seedAtStep(d1.client, "l_1");
    await seedReady(d1.client, "l_2");
    await changeSequence(data);

    await leads().enter(sequence, FIRST, NOW);
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "l_1" }], NOW);

    await expect(places()).resolves.toEqual({ l_1: VISIT.id });
  });
});

describe("moving on", () => {
  it("moves a lead only from the step it is on, with the steps it was planned with", async () => {
    await seedAtStep(d1.client, "l_1");
    const next = { ...FIRST, from: VISIT.id, leadId: "l_1", stepId: EMAIL_WITH_MESSAGE.id };

    await leads().move({ ...sequence, changeId: "older" }, [next], NOW);
    await expect(places()).resolves.toEqual({ l_1: VISIT.id });

    await leads().move(sequence, [next, { ...next, leadId: "gone" }], NOW);
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "l_1" }], NOW);
    await expect(places()).resolves.toEqual({ l_1: EMAIL_WITH_MESSAGE.id });
    await expect(leads().listWithoutStep({ campaignId: "p_1", limit: 5 })).resolves.toEqual([
      { leadId: "l_1", stepId: EMAIL_WITH_MESSAGE.id },
    ]);

    await leads().move(sequence, [{ ...END, from: EMAIL_WITH_MESSAGE.id, leadId: "l_1" }], NOW);
    await expect(d1.client.sequenceLead.findFirst()).resolves.toMatchObject({
      ...END,
      endedAt: NOW,
    });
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
    await leads().stop({ behindReply: [EMAIL_WITH_MESSAGE.id], campaignId: "p_1", ...LAST });

    const rows = await d1.client.sequenceLead.findMany({ orderBy: { leadId: "asc" } });
    const on = { endedAt: null, endLine: null, outcome: null, stoppedStepId: null };
    const stopped = {
      endedAt: LAST.endedAt,
      endLine: null,
      outcome: "stopped",
      stepId: null,
      stoppedStepId: VISIT.id,
    };
    const replied = { ...LAST, outcome: "replied", stepId: null, stoppedStepId: null };
    expect(rows).toMatchObject([
      { leadId: "contacted", ...on, stepId: VISIT.id },
      { leadId: "hidden", ...stopped },
      { leadId: "meeting", ...replied },
      { leadId: "ready", ...on, stepId: VISIT.id },
      { leadId: "rejected", ...stopped },
      { leadId: "replied", ...replied },
      { leadId: "thanked", ...on, stepId: EMAIL_WITH_MESSAGE.id },
      { leadId: "won", ...stopped },
    ]);
  });

  it("moves a lead who replied from wherever they are, unless they were stopped", async () => {
    await seedAtStep(d1.client, "ended", { answer: "replied" });
    await seedAtStep(d1.client, "stopped", { answer: "replied" });
    await seedAtStep(d1.client, "moved", { answer: "replied", leftAt: NOW });
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "ended" }], NOW);
    await d1.client.sequenceLead.update({
      where: { leadId: "stopped" },
      data: { outcome: "stopped", stepId: null },
    });
    const next = { ...FIRST, from: null, stepId: EMAIL_WITH_MESSAGE.id };
    await leads().move(
      sequence,
      [
        { ...next, leadId: "ended" },
        { ...next, leadId: "stopped" },
        { ...next, leadId: "moved" },
      ],
      NOW,
    );

    await expect(places()).resolves.toEqual({
      ended: EMAIL_WITH_MESSAGE.id,
      moved: VISIT.id,
      stopped: null,
    });
    await expect(
      d1.client.sequenceLead.findUnique({ where: { leadId: "ended" } }),
    ).resolves.toMatchObject({ endedAt: null });
  });

  it.each<[string, Partial<Prisma.LeadStepUncheckedCreateInput>[], string]>([
    ["without a text", [{ state: "done", type: "connect" }], "declined"],
    ["whose last text got no reply", [{ state: "done", type: "email" }], "quiet"],
    ["whose last text couldn't go out", [{ state: "skipped", type: "message" }], "skipped"],
    [
      "whose Follow-up was skipped after an email",
      [
        { state: "done", type: "email" },
        { state: "skipped", type: "followup" },
      ],
      "skipped",
    ],
    [
      "who replied before",
      [
        { answer: "replied", state: "done", type: "email" },
        { state: "done", type: "message" },
      ],
      "replied",
    ],
  ])("ends for somebody %s", async (_name, steps, outcome) => {
    await seedAtStep(d1.client, "l_1");

    for (const [index, step] of steps.entries()) {
      await d1.client.leadStep.create({
        data: {
          arrivedAt: NOW,
          campaignId: "p_1",
          dueAt: NOW,
          leadId: "l_1",
          stepId: `text_${String(index)}`,
          type: "email",
          waitsUntil: NOW,
          ...step,
        },
      });
    }

    const end = { ...END, from: VISIT.id, leadId: "l_1", outcome: "declined" } as const;
    await leads().move(sequence, [end], NOW);
    await expect(d1.client.sequenceLead.findFirst()).resolves.toMatchObject({ outcome });
  });

  it("stops who a member writes to, and leaves who replied until they have moved", async () => {
    await seedAtStep(d1.client, "taken");
    await d1.client.lead.update({ where: { id: "taken" }, data: { status: "replied" } });
    await seedMessageTo(d1.client, "taken");
    await seedAtStep(d1.client, "replied", { answer: "replied", state: "done" });
    await d1.client.lead.update({ where: { id: "replied" }, data: { status: "replied" } });
    await seedAtStep(d1.client, "earlier");
    await seedMessageTo(d1.client, "earlier", { occurredAt: minutesFromNow(-1) });
    await leads().stop({ behindReply: [], campaignId: "p_1", ...LAST });

    await expect(places()).resolves.toEqual({
      earlier: VISIT.id,
      replied: VISIT.id,
      taken: null,
    });
    await expect(
      d1.client.sequenceLead.findUnique({ where: { leadId: "taken" } }),
    ).resolves.toMatchObject({ outcome: "stopped" });
  });

  it("ends for who replied to something else, once and not while it is edited", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "taken");
    await seedMessageTo(d1.client, "taken");

    await changeSequence({ editingSince: NOW });
    await leads().endReplied("l_1", LAST);
    await expect(places()).resolves.toMatchObject({ l_1: VISIT.id });

    await changeSequence({ editingSince: null });
    await leads().endReplied("l_1", LAST);
    await leads().endReplied("taken", LAST);
    await expect(places()).resolves.toEqual({ l_1: null, taken: VISIT.id });
    await expect(
      d1.client.sequenceLead.findUnique({ where: { leadId: "l_1" } }),
    ).resolves.toMatchObject({ ...LAST, outcome: "replied" });
  });

  it("goes with its lead", async () => {
    await seedAtStep(d1.client, "l_1");
    await d1.client.lead.delete({ where: { id: "l_1" } });

    await expect(d1.client.sequenceLead.count()).resolves.toBe(0);
    await expect(d1.client.leadStep.count()).resolves.toBe(0);
  });
});

describe("ending it for one lead", () => {
  const SOON = minutesFromNow(1);
  const PRESS = { canUndoUntil: minutesFromNow(2), stoppedAt: SOON };
  const STOPPED = {
    endedAt: SOON,
    endLine: null,
    outcome: "stopped",
    stepId: null,
    stoppedStepId: VISIT.id,
  };
  const own = (leadId: string) => ({ leadId, organizationId: "o_1" });
  const read = async () => d1.client.sequenceLead.findUnique({ where: { leadId: "l_1" } });

  beforeEach(async () => {
    await seedAtStep(d1.client, "l_1");
  });

  it("stops where they stand, once, and comes back to the same step in time", async () => {
    const before = await d1.client.leadStep.findFirst();
    await leads().stopByPress("l_1", PRESS);
    await leads().stopByPress("l_1", { canUndoUntil: NOW, stoppedAt: NOW });
    await expect(read()).resolves.toMatchObject({ ...STOPPED, canUndoUntil: PRESS.canUndoUntil });

    await expect(leads().undoPress("l_1", PRESS.canUndoUntil)).resolves.toBe(false);
    await expect(leads().undoPress("l_1", SOON)).resolves.toBe(true);
    await expect(leads().undoPress("l_1", SOON)).resolves.toBe(false);
    await expect(read()).resolves.toMatchObject({
      canUndoUntil: null,
      endedAt: null,
      outcome: null,
      stepId: VISIT.id,
      stoppedStepId: null,
    });
    await expect(d1.client.leadStep.findFirst()).resolves.toEqual(before);
  });

  it("stays over once a member took over, whatever was pressed before", async () => {
    await leads().takeOver({ leadId: "l_1", organizationId: "o_2" }, NOW);
    await expect(read()).resolves.toMatchObject({ outcome: null, stepId: VISIT.id });

    await leads().takeOver(own("l_1"), SOON);
    await expect(read()).resolves.toMatchObject({ ...STOPPED, canUndoUntil: null });
    await expect(leads().undoPress("l_1", SOON)).resolves.toBe(false);

    await seedAtStep(d1.client, "l_2");
    await leads().stopByPress("l_2", PRESS);
    await leads().takeOver(own("l_2"), minutesFromNow(5));
    await expect(leads().undoPress("l_2", SOON)).resolves.toBe(false);
    await expect(
      d1.client.sequenceLead.findUnique({ where: { leadId: "l_2" } }),
    ).resolves.toMatchObject({ ...STOPPED, canUndoUntil: null });
  });

  it("isn't taken back once a member wrote to them", async () => {
    await leads().stopByPress("l_1", PRESS);
    await seedMessageTo(d1.client, "l_1");
    await expect(leads().undoPress("l_1", SOON)).resolves.toBe(false);
  });

  it("changes nothing for who is through, or never came in", async () => {
    await leads().move(sequence, [{ ...END, from: VISIT.id, leadId: "l_1" }], NOW);
    await leads().takeOver(own("l_1"), SOON);
    await leads().stopByPress("l_1", PRESS);
    await expect(read()).resolves.toMatchObject({ ...END, endedAt: NOW });
    await expect(leads().undoPress("l_2", SOON)).resolves.toBe(false);
  });

  it("is found for the lead's own organization alone", async () => {
    await expect(leads().findByLead(own("l_1"))).resolves.toEqual({
      campaignId: "p_1",
      endedAt: null,
      endLine: null,
      enteredAt: NOW,
      leadId: "l_1",
      outcome: null,
      stepId: VISIT.id,
      stoppedStepId: null,
    });
    await expect(leads().findByLead({ leadId: "l_1", organizationId: "o_2" })).resolves.toBeNull();
    await expect(leads().isOnStep({ leadId: "l_1", stepId: VISIT.id })).resolves.toBe(true);
    await leads().takeOver(own("l_1"), SOON);
    await expect(leads().isOnStep({ leadId: "l_1", stepId: VISIT.id })).resolves.toBe(false);
  });
});

describe("whose message may be from a lead", () => {
  const ARRIVED = { unipileAccountId: "acc_a_1", writtenBefore: minutesFromNow(10) };
  const TOBIN = { personId: "tobin" };

  async function seedReached(
    leadId: string,
    step: Partial<Prisma.LeadStepUncheckedCreateInput> = {},
  ): Promise<void> {
    await seedAtStep(d1.client, leadId, {
      claimedAt: NOW,
      emailAddress: "tobin@example.com",
      personAddress: `https://linkedin.com/in/${leadId}`,
      personId: "tobin",
      senderId: "u_1",
      state: "done",
      ...step,
    });
  }

  async function reachedIds(
    from: Parameters<SequenceLeadRepository["listReached"]>[0] = TOBIN,
    arrived: Partial<typeof ARRIVED> = {},
  ): Promise<string[]> {
    const reached = await leads().listReached(from, { ...ARRIVED, ...arrived });
    return reached.map(({ leadId }) => leadId);
  }

  it("is one that the account's member reached before, the last one first", async () => {
    await seedReached("l_1");
    await seedReached("l_2", { claimedAt: minutesFromNow(5), state: "doing" });
    await seedReached("l_3", { claimedAt: minutesFromNow(10) });

    await expect(leads().listReached(TOBIN, ARRIVED)).resolves.toEqual([
      {
        leadId: "l_2",
        organizationId: "o_1",
        personAddress: "https://linkedin.com/in/l_2",
        reachedAt: minutesFromNow(5),
        sendingAccountId: "a_1",
        userId: "u_1",
      },
      expect.objectContaining({ leadId: "l_1", reachedAt: NOW }),
    ]);
    await expect(reachedIds({ emailAddress: "tobin@example.com" })).resolves.toEqual([
      "l_2",
      "l_1",
    ]);
    await expect(reachedIds({ leadId: "l_1" })).resolves.toEqual(["l_1"]);
  });

  it("is nobody whom no step reached, whatever the lead's details say", async () => {
    await seedReached("l_1", { emailAddress: null });
    await seedReached("l_2", { personAddress: null, personId: null });
    await seedPerson(d1.client, "person", { email: "tobin@example.com" });
    await d1.client.lead.update({
      data: { contactPersonId: "person", editedEmail: "tobin@example.com" },
      where: { id: "l_1" },
    });

    await expect(reachedIds({ emailAddress: "tobin@example.com" })).resolves.toEqual(["l_2"]);
    await expect(reachedIds()).resolves.toEqual(["l_1"]);
    await expect(reachedIds({ personId: "somebody" })).resolves.toEqual([]);
    await expect(reachedIds({ leadId: "l_3" })).resolves.toEqual([]);
  });

  it.each<[string, Partial<Prisma.LeadStepUncheckedCreateInput>]>([
    ["only waits", { claimedAt: null, state: "waiting" }],
    ["was skipped", { state: "skipped" }],
    ["was done before the sequence came to it", { state: "known" }],
    ["came back", { answer: "bounced" }],
    ["was carried out by somebody else", { senderId: "u_ben" }],
    ["was carried out before anybody wrote down who did it", { senderId: null }],
  ])("is nobody whose step %s", async (_what, step) => {
    await seedReached("l_1", step);
    await expect(reachedIds()).resolves.toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["is through", async () => d1.client.sequenceLead.updateMany({ data: END })],
    ...(["hidden", "rejected", "won", "new"] as const).map(
      (status): [string, () => Promise<unknown>] => [
        `is ${status}`,
        async () => d1.client.lead.updateMany({ data: { status } }),
      ],
    ),
    [
      "replied without the sequence",
      async () => d1.client.lead.updateMany({ data: { status: "replied" } }),
    ],
    [
      "has a meeting without the sequence",
      async () => d1.client.lead.updateMany({ data: { status: "meeting" } }),
    ],
    [
      "waits to be moved for a reply",
      async () => d1.client.leadStep.updateMany({ data: { answer: "replied" } }),
    ],
    ["got a message by hand", async () => seedMessageTo(d1.client, "l_1")],
    ["has a sequence that is a draft again", async () => changeSequence({ status: "draft" })],
    ["has another sender by now", async () => changeSequence({ senderId: null })],
    ["has no campaign any more", async () => d1.client.campaign.deleteMany()],
  ])("is nobody who %s", async (_what, happen) => {
    await seedReached("l_1");
    await expect(reachedIds()).resolves.toEqual(["l_1"]);
    await happen();
    await expect(reachedIds()).resolves.toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["is paused", async () => changeSequence({ status: "paused" })],
    ["is being edited", async () => changeSequence({ editingSince: NOW })],
    [
      "goes on after a reply",
      async () => {
        await d1.client.leadStep.updateMany({ data: { answer: "replied", leftAt: NOW } });
        await d1.client.lead.updateMany({ data: { status: "replied" } });
      },
    ],
  ])("is still one whose sequence %s", async (_what, happen) => {
    await seedReached("l_1");
    await happen();
    await expect(reachedIds()).resolves.toEqual(["l_1"]);
  });

  it("is nobody for a colleague, another organization or an account that is gone", async () => {
    await seedReached("l_1");
    await seedUser(d1.client, "u_ben");
    await seedAccount(d1.client, "a_ben", { organizationId: "o_1", userId: "u_ben" });
    await seedOrganization(d1.client, "o_other");
    await seedAccount(d1.client, "a_other", { organizationId: "o_other", userId: "u_1" });

    await expect(reachedIds()).resolves.toEqual(["l_1"]);
    await expect(reachedIds(TOBIN, { unipileAccountId: "acc_a_ben" })).resolves.toEqual([]);
    await expect(reachedIds(TOBIN, { unipileAccountId: "acc_a_other" })).resolves.toEqual([]);
    await d1.client.sendingAccount.update({
      data: { connectedAt: null, removedAt: NOW },
      where: { id: "a_1" },
    });
    await expect(reachedIds()).resolves.toEqual([]);
  });
});
