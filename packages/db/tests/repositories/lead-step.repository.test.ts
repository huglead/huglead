import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type ChangedWait,
  type LeadArrival,
  type LeadStep,
  LeadStepRepository,
  type LeadStepWords,
} from "../../src/repositories/lead-step.repository.js";
import type { RunningSteps } from "../../src/repositories/running-sequence.js";
import { seedLead, seedUser } from "../helpers/d1-fixtures.js";
import {
  minutesFromNow,
  moveToSecondCampaign,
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

const OWNER = { kind: "linkedin", owner: "me_1" } as const;
const WAIT = { kind: "random", max: 3, min: 2, n: 2, unit: "days" } as const;
const WORDS: LeadStepWords = {
  changeId: "c_1",
  lastReplyId: null,
  reader: "Tobin",
  subject: "Hello",
  target: "l_1@example.com",
  text: "Hi Tobin",
};
const CLAIM = {
  claimedAt: NOW,
  handsFreeSince: minutesFromNow(-20),
  id: "s_l_1",
  leadStatuses: ["ready", "contacted"],
  person: { addresses: [], emailAddress: null, leadId: "l_1", others: [], profileAddress: null },
  personAddress: null,
  postId: null,
  sendingAccountId: "a_1",
  text: null,
} as const;

let sequence: RunningSteps;

function steps(): LeadStepRepository {
  return new LeadStepRepository(d1.client);
}

function arrival(data: Partial<LeadArrival> = {}): LeadArrival {
  return {
    arrivedAt: NOW,
    from: VISIT.id,
    leadId: "l_1",
    stepId: EMAIL_WITH_MESSAGE.id,
    type: "email",
    wait: WAIT,
    waitsUntil: minutesFromNow(60),
    ...data,
  };
}

async function changeSequence(data: Prisma.CampaignSequenceUncheckedUpdateInput): Promise<void> {
  await d1.client.campaignSequence.update({ where: { campaignId: "p_1" }, data });
}

async function claim(data: Partial<Parameters<LeadStepRepository["claim"]>[0]> = {}) {
  return steps().claim({ ...CLAIM, changeId: sequence.changeId, ...data });
}

async function read(id = "s_l_1"): Promise<LeadStep | null> {
  return steps().findById(id);
}

async function seedInvitation(
  leadId: string,
  accepted: Partial<Prisma.LeadConnectionUncheckedCreateInput> = {},
  step: Partial<Prisma.LeadStepUncheckedCreateInput> = {},
): Promise<void> {
  const leadStepId = await seedAtStep(d1.client, leadId, {
    claimedAt: NOW,
    doneAt: minutesFromNow(1),
    senderId: "u_1",
    state: "done",
    type: "connect",
    ...step,
  });
  await seedMessageTo(d1.client, leadId, { kind: "request", leadStepId });
  await d1.client.leadConnection.create({
    data: {
      acceptedAt: minutesFromNow(30),
      address: `https://linkedin.com/in/${leadId}`,
      leadId,
      organizationId: "o_1",
      personId: `person_${leadId}`,
      readAt: NOW,
      relation: "connected",
      sendingAccountId: "a_1",
      ...accepted,
    },
  });
}

beforeEach(async () => {
  sequence = await seedRunning(d1.client, "1");
});

describe("arriving at a step", () => {
  it("writes one row for each lead and step, however often it is repeated", async () => {
    await seedAtStep(d1.client, "l_1");

    await steps().create(sequence, [arrival(), arrival({ leadId: "gone" })]);
    await steps().create(sequence, [arrival({ wait: null, waitsUntil: minutesFromNow(90) })]);

    const rows = await d1.client.leadStep.findMany({ where: { type: "email" } });
    expect(rows).toEqual([
      expect.objectContaining({
        arrivedAt: NOW,
        campaignId: "p_1",
        dueAt: minutesFromNow(60),
        handedOutAt: null,
        leadId: "l_1",
        state: "waiting",
        stepId: EMAIL_WITH_MESSAGE.id,
        wait: WAIT,
        waitsUntil: minutesFromNow(60),
      }),
    ]);
  });

  it("takes no wait for a step that has no timing", async () => {
    await seedAtStep(d1.client, "l_1");
    await steps().create(sequence, [arrival({ wait: null })]);

    await expect(d1.client.leadStep.findFirst({ where: { type: "email" } })).resolves.toMatchObject(
      { wait: null },
    );
  });

  it("neither arrives nor leaves with steps that changed meanwhile", async () => {
    const id = await seedAtStep(d1.client, "l_1");
    const older = { ...sequence, changeId: "older" };

    await steps().create(older, [arrival()]);
    await steps().leave(older, [{ answer: null, id }], NOW);
    await expect(d1.client.leadStep.count()).resolves.toBe(1);
    await expect(read()).resolves.toMatchObject({ leftAt: null });

    await steps().leave(sequence, [{ answer: null, id }], NOW);
    await expect(read()).resolves.toMatchObject({ leftAt: NOW });
  });

  it("lets a lead who had finished arrive at the end of an edit, and not before or after", async () => {
    await seedAtStep(d1.client, "l_1");
    await d1.client.sequenceLead.updateMany({
      data: { endLine: "root", outcome: "done", stepId: null },
    });
    const arrive = async () =>
      steps().create({ ...sequence, isEditing: true }, [arrival({ from: null })]);
    await arrive();
    await expect(d1.client.leadStep.count()).resolves.toBe(1);

    await changeSequence({ editingSince: NOW, status: "paused" });
    await steps().create(sequence, [arrival({ from: null })]);
    await expect(d1.client.leadStep.count()).resolves.toBe(1);

    await arrive();
    await arrive();
    await expect(d1.client.leadStep.count({ where: { type: "email" } })).resolves.toBe(1);
  });

  it("doesn't leave a step that was answered since it was looked at", async () => {
    const id = await seedAtStep(d1.client, "l_1", { answer: "replied", state: "done" });
    await steps().leave(sequence, [{ answer: "expired", id }], NOW);

    await expect(read()).resolves.toMatchObject({ leftAt: null });
  });

  it("takes a lead from wherever they are, unless they were stopped", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2");
    await d1.client.sequenceLead.update({
      where: { leadId: "l_2" },
      data: { outcome: "stopped", stepId: null },
    });
    await steps().create(sequence, [
      arrival({ from: null }),
      arrival({ from: null, leadId: "l_2" }),
    ]);

    const arrived = await d1.client.leadStep.findMany({ where: { type: "email" } });
    expect(arrived.map(({ leadId }) => leadId)).toEqual(["l_1"]);
  });
});

describe("the way of a lead", () => {
  it("has every step they came to, in that order, and nobody else's", async () => {
    await seedAtStep(d1.client, "l_1", { state: "done" });
    await seedAtStep(d1.client, "l_2");
    await steps().create(sequence, [arrival({ arrivedAt: minutesFromNow(5) })]);

    const way = await steps().listByLead("l_1");

    expect(way.map(({ leadId, stepId }) => [leadId, stepId])).toEqual([
      ["l_1", VISIT.id],
      ["l_1", EMAIL_WITH_MESSAGE.id],
    ]);
    expect(way[0]).toEqual(await read());
    await expect(steps().listByLead("gone")).resolves.toEqual([]);
  });
});

describe("what a run has to look at", () => {
  const campaign = { campaignId: "p_1", limit: 10 };

  it("lists the steps that are over, as long as the lead stands on them", async () => {
    await seedAtStep(d1.client, "waits");
    await seedAtStep(d1.client, "works", { state: "doing" });
    await seedAtStep(d1.client, "asked", { answerBy: minutesFromNow(60), state: "done" });
    await seedAtStep(d1.client, "accepted", {
      answer: "accepted",
      answerBy: minutesFromNow(60),
      state: "done",
    });
    await seedAtStep(d1.client, "known", { state: "known" });
    await seedAtStep(d1.client, "skipped", { skippedFor: "no_post", state: "skipped" });
    await seedAtStep(d1.client, "visited", { state: "done" });
    await seedAtStep(d1.client, "moved", { state: "done" });
    await d1.client.sequenceLead.update({
      where: { leadId: "moved" },
      data: { stepId: EMAIL_WITH_MESSAGE.id },
    });

    const over = await steps().listOver(campaign);

    expect(over.map(({ leadId }) => leadId).toSorted()).toEqual([
      "accepted",
      "known",
      "skipped",
      "visited",
    ]);
    expect(over.find(({ leadId }) => leadId === "skipped")).toEqual({
      answer: null,
      id: "s_skipped",
      leadId: "skipped",
      skippedFor: "no_post",
      state: "skipped",
      stepId: VISIT.id,
    });
  });

  it("lists what is due", async () => {
    await seedAtStep(d1.client, "due");
    await seedAtStep(d1.client, "later", { dueAt: minutesFromNow(1) });
    await seedAtStep(d1.client, "follows", { type: "follow" });
    const page = { ...campaign, before: NOW };

    await expect(steps().listDue(page, ["visit"])).resolves.toEqual([
      { id: "s_due", leadId: "due" },
    ]);
  });

  it("lists the invitations without an answer in time", async () => {
    const connect = { state: "done", type: "connect" } as const;
    await seedAtStep(d1.client, "expired", { ...connect, answerBy: NOW });
    await seedAtStep(d1.client, "patient", { ...connect, answerBy: minutesFromNow(1) });
    await seedAtStep(d1.client, "stopped", { ...connect, answerBy: NOW });
    await seedAtStep(d1.client, "written", { ...connect, answerBy: NOW, type: "message" });
    await d1.client.sequenceLead.update({ where: { leadId: "stopped" }, data: { stepId: null } });

    const unanswered = await steps().listUnansweredInvitations({ ...campaign, before: NOW });
    expect(unanswered.map(({ leadId }) => leadId)).toEqual(["expired"]);
  });
});

describe("the clock of a step", () => {
  const TYPES = {
    email: ["email", "followup"],
    linkedin: ["visit", "message", "connect"],
  } as const;
  const BACK = { now: minutesFromNow(600), quietUntil: minutesFromNow(660) };
  const asked = { state: "done", type: "connect" } as const;

  async function signOut(status: "disconnected" | "running" = "disconnected"): Promise<void> {
    await d1.client.sendingAccount.update({ where: { id: "a_1" }, data: { status } });
  }

  it("stands still while the account is signed out, for as long as that takes", async () => {
    await seedAtStep(d1.client, "due", { ...asked, answerBy: minutesFromNow(5) });
    await seedAtStep(d1.client, "patient", { ...asked, answerBy: minutesFromNow(6000) });
    await steps().hold(TYPES, NOW);
    await expect(read("s_due")).resolves.toMatchObject({ heldSince: null });

    await signOut();
    await steps().hold(TYPES, NOW);
    await steps().hold(TYPES, minutesFromNow(300));
    await expect(read("s_due")).resolves.toMatchObject({ heldSince: NOW });
    await steps().release(TYPES, BACK);
    await expect(read("s_due")).resolves.toMatchObject({ heldSince: NOW });

    await signOut("running");
    const campaign = { before: BACK.now, campaignId: "p_1", limit: 9 };
    await expect(steps().listUnansweredInvitations(campaign)).resolves.toEqual([]);
    await steps().release(TYPES, BACK);
    await expect(read("s_due")).resolves.toMatchObject({
      answerBy: BACK.quietUntil,
      heldSince: null,
    });
    await expect(read("s_patient")).resolves.toMatchObject({ answerBy: minutesFromNow(6600) });
  });

  it("goes on for the other account, and for whoever is answered or done", async () => {
    await seedAtStep(d1.client, "emailed", {
      answerBy: NOW,
      state: "done",
      stepId: EMAIL_WITH_MESSAGE.id,
      type: "email",
    });
    await seedAtStep(d1.client, "answered", { ...asked, answer: "accepted", answerBy: NOW });
    await seedAtStep(d1.client, "visited", { state: "done" });
    await seedAccount(
      d1.client,
      "a_mail",
      { organizationId: "o_1", userId: "u_1" },
      { kind: "email" },
    );
    await signOut();
    await steps().hold(TYPES, NOW);

    await expect(d1.client.leadStep.count({ where: { heldSince: { not: null } } })).resolves.toBe(
      0,
    );
  });

  it("holds the steps of a paused sequence and of a removed account, too", async () => {
    await seedAtStep(d1.client, "l_1");
    await changeSequence({ status: "paused" });
    await d1.client.sendingAccount.update({ where: { id: "a_1" }, data: { connectedAt: null } });
    await steps().hold(TYPES, NOW);

    await expect(read()).resolves.toMatchObject({ heldSince: NOW });
  });

  it("gives an answer time to arrive before the next step, but not somebody who got nothing", async () => {
    await seedAtStep(d1.client, "new", { waitsUntil: NOW });
    await seedAtStep(d1.client, "written", { waitsUntil: NOW });
    await seedAtStep(d1.client, "patient", { dueAt: minutesFromNow(900), waitsUntil: BACK.now });

    for (const leadId of ["written", "patient"]) {
      await d1.client.leadStep.create({
        data: {
          arrivedAt: NOW,
          campaignId: "p_1",
          dueAt: NOW,
          leadId,
          state: "done",
          stepId: EMAIL_WITH_MESSAGE.id,
          type: "email",
          waitsUntil: NOW,
        },
      });
    }

    await signOut();
    await steps().hold(TYPES, NOW);
    await signOut("running");
    const plan = {
      now: BACK.now,
      places: { visit: { count: 9, name: "visit" } },
      staleBefore: NOW,
    };
    await expect(steps().listPlannable(OWNER, plan)).resolves.toEqual([]);
    await steps().release(TYPES, BACK);

    const { quietUntil } = BACK;
    await expect(read("s_new")).resolves.toMatchObject({ dueAt: NOW, waitsUntil: NOW });
    await expect(read("s_written")).resolves.toMatchObject({
      dueAt: quietUntil,
      handedOutAt: null,
      waitsUntil: quietUntil,
    });
    await expect(read("s_patient")).resolves.toMatchObject({
      dueAt: minutesFromNow(900),
      waitsUntil: quietUntil,
    });
    await expect(steps().listPlannable(OWNER, plan)).resolves.toHaveLength(3);
  });
});

describe("steps that nobody finishes", () => {
  it("counts one whose result got lost as done since its claim", async () => {
    const connect = { stepId: EMAIL_WITH_MESSAGE.id, type: "connect" } as const;
    await seedAtStep(d1.client, "visits", { claimedAt: NOW, state: "doing" });
    await seedAtStep(d1.client, "asks", { ...connect, claimedAt: NOW, state: "doing", tries: 2 });
    await seedAtStep(d1.client, "fresh", { claimedAt: minutesFromNow(1), state: "doing" });

    await steps().settleStuck({
      answerDays: { [EMAIL_WITH_MESSAGE.id]: 7 },
      campaignId: "p_1",
      claimedUntil: NOW,
    });

    await expect(read("s_visits")).resolves.toMatchObject({
      answerBy: null,
      answerDays: null,
      doneAt: NOW,
      state: "done",
    });
    await expect(read("s_asks")).resolves.toMatchObject({
      answerBy: minutesFromNow(10_080),
      answerDays: 7,
      doneAt: NOW,
      state: "done",
      tries: 0,
    });
    await expect(read("s_fresh")).resolves.toMatchObject({ doneAt: null, state: "doing" });
  });

  it("skips only steps that still wait", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2", { state: "doing" });
    await steps().skip(["s_l_1", "s_l_2"], "no_profile", NOW);

    await expect(read()).resolves.toMatchObject({
      doneAt: NOW,
      skippedFor: "no_profile",
      state: "skipped",
    });
    await expect(read("s_l_2")).resolves.toMatchObject({ skippedFor: null, state: "doing" });
  });
});

describe("the end of an edit", () => {
  const ONE_DAY = 1440;
  const DAY = { kind: "fixed", max: 3, min: 2, n: 1, unit: "days" } as const;
  const TWO_DAYS = { ...DAY, n: 2 } as const;
  const edited = (): RunningSteps => ({ ...sequence, isEditing: true });

  function changed(
    { from, to }: { from: number; to: readonly [number, number] },
    wait: Partial<ChangedWait> = {},
  ): ChangedWait {
    return {
      longestMs: to[1] * 60_000,
      longestStoredMs: from * 60_000,
      shortestMs: to[0] * 60_000,
      stepId: VISIT.id,
      stored: JSON.stringify(DAY),
      wait: TWO_DAYS,
      ...wait,
    };
  }

  async function rows(): Promise<unknown[]> {
    return d1.client.leadStep.findMany({ orderBy: { id: "asc" } });
  }

  async function waitOf(id: string) {
    return d1.client.leadStep.findUnique({
      where: { id },
      select: { dueAt: true, handedOutAt: true, wait: true, waitsUntil: true },
    });
  }

  beforeEach(async () => {
    await changeSequence({ editingSince: NOW });
  });

  it("finds each wait that somebody still waits for, once", async () => {
    const email = { stepId: EMAIL_WITH_MESSAGE.id, type: "email" } as const;
    await expect(steps().listWaits("p_1")).resolves.toEqual([]);
    await seedAtStep(d1.client, "l_1", { wait: DAY });
    await seedAtStep(d1.client, "l_2", { wait: DAY });
    await seedAtStep(d1.client, "l_3", { wait: TWO_DAYS });
    await seedAtStep(d1.client, "l_4", { ...email, wait: DAY });
    await seedAtStep(d1.client, "without");
    await seedAtStep(d1.client, "works", { state: "doing", wait: WAIT });
    await seedAtStep(d1.client, "visited", { state: "done", wait: WAIT });

    const waits = await steps().listWaits("p_1");
    const found = waits.map(({ stepId, stored, wait }) => [stepId, wait.n, JSON.parse(stored)]);
    expect(found).toHaveLength(3);
    expect(found).toEqual(
      expect.arrayContaining([
        [VISIT.id, 1, DAY],
        [VISIT.id, 2, TWO_DAYS],
        [email.stepId, 1, DAY],
      ]),
    );
    await expect(steps().listWaits("p_2")).resolves.toEqual([]);
  });

  it("counts a changed wait from the arrival, never into the past, and only once", async () => {
    await seedAtStep(d1.client, "fresh", {
      dueAt: minutesFromNow(1500),
      wait: DAY,
      waitsUntil: minutesFromNow(ONE_DAY),
    });
    await seedAtStep(d1.client, "late", {
      arrivedAt: minutesFromNow(-3000),
      dueAt: minutesFromNow(700),
      wait: DAY,
      waitsUntil: minutesFromNow(-3000 + ONE_DAY),
    });
    const change = changed({ from: ONE_DAY, to: [2 * ONE_DAY, 2 * ONE_DAY] });

    await steps().changeWaits(edited(), [change], NOW);

    const waitsUntil = minutesFromNow(2 * ONE_DAY);
    await expect(waitOf("s_fresh")).resolves.toEqual({
      dueAt: waitsUntil,
      handedOutAt: null,
      wait: TWO_DAYS,
      waitsUntil,
    });
    await expect(waitOf("s_late")).resolves.toEqual({
      dueAt: NOW,
      handedOutAt: null,
      wait: TWO_DAYS,
      waitsUntil: minutesFromNow(-3000 + 2 * ONE_DAY),
    });

    const before = await rows();
    await steps().changeWaits(edited(), [change], minutesFromNow(60));
    await expect(rows()).resolves.toEqual(before);
  });

  it("leaves every other wait and every step that isn't waiting as it was", async () => {
    await seedAtStep(d1.client, "same", { wait: TWO_DAYS });
    await seedAtStep(d1.client, "elsewhere", { stepId: EMAIL_WITH_MESSAGE.id, wait: DAY });
    await seedAtStep(d1.client, "without");
    await seedAtStep(d1.client, "works", { state: "doing", wait: DAY });
    await seedAtStep(d1.client, "visited", { state: "done", wait: DAY });
    const before = await rows();
    const change = changed({ from: ONE_DAY, to: [0, 0] });

    await steps().changeWaits(edited(), [change], minutesFromNow(5));
    await steps().changeWaits(edited(), [], minutesFromNow(5));
    await expect(rows()).resolves.toEqual(before);
  });

  it("changes no time with other steps, or when nobody edits them", async () => {
    await seedAtStep(d1.client, "waits", { wait: DAY });
    await seedAtStep(d1.client, "asked", { answerBy: NOW, answerDays: 1, state: "done" });
    const before = await rows();
    const change = changed({ from: ONE_DAY, to: [0, 0] });

    for (const other of [sequence, { ...edited(), changeId: "older" }]) {
      await steps().changeWaits(other, [change], minutesFromNow(5));
      await steps().changeAnswerDays(other, { [VISIT.id]: 5 });
    }

    await changeSequence({ editingSince: null });
    await steps().changeWaits(edited(), [change], minutesFromNow(5));
    await steps().changeAnswerDays(edited(), { [VISIT.id]: 5 });
    await expect(rows()).resolves.toEqual(before);
  });

  it("keeps whoever was put off for longer than they had to wait", async () => {
    const putOffTo = minutesFromNow(ONE_DAY + 120);
    await seedAtStep(d1.client, "put_off", { wait: DAY, waitsUntil: putOffTo });
    await seedAtStep(d1.client, "waits", { wait: DAY, waitsUntil: minutesFromNow(ONE_DAY) });
    const sooner = { ...DAY, kind: "now" } as const;
    await steps().changeWaits(
      edited(),
      [changed({ from: ONE_DAY, to: [0, 0] }, { wait: sooner })],
      minutesFromNow(5),
    );

    await expect(waitOf("s_put_off")).resolves.toMatchObject({
      dueAt: putOffTo,
      waitsUntil: putOffTo,
    });
    await expect(waitOf("s_waits")).resolves.toMatchObject({
      dueAt: minutesFromNow(5),
      waitsUntil: NOW,
    });

    const later = { stored: JSON.stringify(sooner), wait: TWO_DAYS };
    await steps().changeWaits(
      edited(),
      [changed({ from: 0, to: [2 * ONE_DAY, 2 * ONE_DAY] }, later)],
      minutesFromNow(5),
    );
    await expect(waitOf("s_put_off")).resolves.toMatchObject({
      waitsUntil: minutesFromNow(2 * ONE_DAY),
    });
  });

  it("draws a time of their own for everybody, from the shortest wait to the longest", async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `l_${String(index)}`);

    for (const id of ids) {
      await seedAtStep(d1.client, id, { wait: DAY });
    }

    await steps().changeWaits(
      edited(),
      [changed({ from: ONE_DAY, to: [2 * ONE_DAY, 3 * ONE_DAY] }, { wait: WAIT })],
      NOW,
    );

    const drawn = await d1.client.leadStep.findMany();
    const times = drawn.map(({ waitsUntil }) => waitsUntil.getTime());
    expect(Math.min(...times)).toBeGreaterThanOrEqual(minutesFromNow(2 * ONE_DAY).getTime());
    expect(Math.max(...times)).toBeLessThanOrEqual(minutesFromNow(3 * ONE_DAY).getTime());
    expect(new Set(times).size).toBeGreaterThan(ids.length / 2);
    expect(drawn.every(({ dueAt, waitsUntil }) => dueAt.getTime() === waitsUntil.getTime())).toBe(
      true,
    );
  });

  it.each([
    ["more", 5],
    ["fewer", 1],
  ])("gives whoever is asked %s days to answer, once", async (_what, days) => {
    const asked = { answerDays: 3, claimedAt: NOW, state: "done" } as const;
    await seedAtStep(d1.client, "asked", { ...asked, answerBy: minutesFromNow(3 * ONE_DAY) });
    await seedAtStep(d1.client, "held", { ...asked, answerBy: minutesFromNow(3 * ONE_DAY + 90) });

    await steps().changeAnswerDays(edited(), { [VISIT.id]: days });
    await steps().changeAnswerDays(edited(), { [VISIT.id]: days });

    await expect(read("s_asked")).resolves.toMatchObject({
      answerBy: minutesFromNow(days * ONE_DAY),
      answerDays: days,
    });
    await expect(read("s_held")).resolves.toMatchObject({
      answerBy: minutesFromNow(days * ONE_DAY + 90),
      answerDays: days,
    });
  });

  it("gives days to nobody else, and to nobody who was asked before they were written down", async () => {
    const asked = { answerBy: minutesFromNow(3 * ONE_DAY), answerDays: 3, state: "done" } as const;
    await seedAtStep(d1.client, "answered", { ...asked, answer: "accepted" });
    await seedAtStep(d1.client, "same", { ...asked, stepId: EMAIL_WITH_MESSAGE.id, type: "email" });
    await seedAtStep(d1.client, "gone", { ...asked, stepId: "gone" });
    await seedAtStep(d1.client, "before", { ...asked, answerDays: null });
    await seedAtStep(d1.client, "waits");
    const before = await rows();

    await steps().changeAnswerDays(edited(), { [EMAIL_WITH_MESSAGE.id]: 3, [VISIT.id]: 5 });
    await expect(rows()).resolves.toEqual(before);
  });

  it("gives the new days to a step that a job finished with the old ones after the edit", async () => {
    const answerBy = minutesFromNow(3 * ONE_DAY);
    await seedAtStep(d1.client, "l_1", { answerBy, answerDays: 3, state: "done" });
    await changeSequence({ editingSince: null });
    await steps().changeAnswerDays(sequence, { [VISIT.id]: 5 });

    await expect(read()).resolves.toMatchObject({ answerBy: minutesFromNow(5 * ONE_DAY) });
  });
});

describe("planning for one account at the provider", () => {
  const PLAN = {
    now: NOW,
    places: { follow: { count: 10, name: "follow" }, visit: { count: 10, name: "visit" } },
    staleBefore: minutesFromNow(-20),
  } as const;

  async function plannableIds(change: Partial<Parameters<LeadStepRepository["listPlannable"]>[1]>) {
    const plannable = await steps().listPlannable(OWNER, { ...PLAN, ...change });
    return plannable.map(({ id }) => id).toSorted();
  }

  it("lists every waiting step of the sequences that use it", async () => {
    const other = await seedRunning(d1.client, "2", { timeZone: "Asia/Tokyo" });
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2");
    await d1.client.lead.update({ where: { id: "l_2" }, data: { topScore: 95 } });
    await seedAtStep(d1.client, "l_3", { state: "done" });
    await seedAtStep(d1.client, "l_4", { stepId: EMAIL_WITH_MESSAGE.id, type: "email" });
    await seedLead(d1.client, "l_5", { organizationId: "o_2", productId: "p_2" });
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_2", enteredAt: NOW, leadId: "l_5", stepId: VISIT.id },
    });
    await steps().create(other, [
      arrival({ arrivedAt: minutesFromNow(-5), leadId: "l_5", stepId: VISIT.id, type: "visit" }),
    ]);

    const plannable = await steps().listPlannable(OWNER, PLAN);

    expect(plannable.map(({ senderId, timeZone }) => [senderId, timeZone]).toSorted()).toEqual([
      ["u_1", "Europe/Berlin"],
      ["u_1", "Europe/Berlin"],
      ["u_2", "Asia/Tokyo"],
    ]);
    expect(plannable.find(({ id }) => id === "s_l_2")).toEqual({
      arrivedAt: NOW,
      dueAt: NOW,
      handedOutAt: NOW,
      id: "s_l_2",
      score: 95,
      senderId: "u_1",
      timeZone: "Europe/Berlin",
      type: "visit",
      waitsUntil: NOW,
    });

    await d1.client.sendingAccount.update({ where: { id: "a_2" }, data: { status: "locked" } });
    await changeSequence({ status: "paused" });
    await expect(steps().listPlannable(OWNER, PLAN)).resolves.toEqual([]);
  });

  it("has places for each daily limit, so that no step waits behind steps of another kind", async () => {
    for (let lead = 0; lead < 5; lead += 1) {
      await seedAtStep(d1.client, `visit_${String(lead)}`, { handedOutAt: null });
    }

    const arrivedAt = minutesFromNow(60);
    await seedAtStep(d1.client, "comment", { arrivedAt, handedOutAt: null, type: "comment" });
    await seedAtStep(d1.client, "connect", { arrivedAt, handedOutAt: null, type: "connect" });
    await seedAtStep(d1.client, "follow", { arrivedAt, handedOutAt: null, type: "follow" });
    const shared = { count: 1, name: "shared" };

    await expect(
      plannableIds({
        places: { comment: shared, connect: shared, visit: { count: 2, name: "visit" } },
      }),
    ).resolves.toEqual(["s_comment", "s_visit_0", "s_visit_1"]);
  });

  it("takes who came first, whatever was planned, then the better lead, and what comes soonest", async () => {
    const seeds: [string, number, Partial<Prisma.LeadStepUncheckedCreateInput>][] = [
      ["old_but_early", 80, { arrivedAt: minutesFromNow(-90), waitsUntil: minutesFromNow(50) }],
      ["old", 80, { arrivedAt: minutesFromNow(-60), dueAt: minutesFromNow(9000) }],
      ["new", 80, { waitsUntil: minutesFromNow(-30) }],
      ["better", 95, {}],
      ["soon", 80, { waitsUntil: minutesFromNow(5) }],
      ["later", 95, { waitsUntil: minutesFromNow(60) }],
    ];

    for (const [id, topScore, step] of seeds) {
      await seedAtStep(d1.client, id, { handedOutAt: null, ...step });
      await d1.client.lead.update({ where: { id }, data: { topScore } });
    }

    await expect(plannableIds({ places: { visit: { count: 2, name: "visit" } } })).resolves.toEqual(
      ["s_better", "s_old", "s_old_but_early", "s_soon"],
    );
  });

  it("always has what was just handed out, and gives each sender places of their own", async () => {
    await seedAtStep(d1.client, "l_1", { handedOutAt: null });
    await seedAtStep(d1.client, "l_2", { arrivedAt: minutesFromNow(1), handedOutAt: null });
    await seedAtStep(d1.client, "l_3", { arrivedAt: minutesFromNow(2) });
    await seedAtStep(d1.client, "l_4", { arrivedAt: minutesFromNow(3) });
    const other = await seedRunning(d1.client, "2");
    await seedLead(d1.client, "l_5", { organizationId: "o_2", productId: "p_2" });
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_2", enteredAt: NOW, leadId: "l_5", stepId: VISIT.id },
    });
    await steps().create(other, [
      arrival({ arrivedAt: minutesFromNow(4), leadId: "l_5", stepId: VISIT.id, type: "visit" }),
    ]);
    const places = { visit: { count: 1, name: "visit" } };
    const { id: ofOther } = await d1.client.leadStep.findFirstOrThrow({ where: { leadId: "l_5" } });

    await expect(plannableIds({ places })).resolves.toEqual(
      ["s_l_1", "s_l_3", "s_l_4", ofOther].toSorted(),
    );
    await expect(plannableIds({ places, staleBefore: NOW })).resolves.toEqual(
      ["s_l_1", ofOther].toSorted(),
    );
  });

  it("knows an account without an id at the provider by its own", async () => {
    await d1.client.sendingAccount.update({
      where: { id: "a_1" },
      data: { providerUserId: null },
    });
    await seedAtStep(d1.client, "l_1");

    await expect(steps().listPlannable(OWNER, PLAN)).resolves.toEqual([]);
    await expect(steps().listPlannable({ ...OWNER, owner: "a_1" }, PLAN)).resolves.toHaveLength(1);
  });

  it("counts what the account did in a sequence and by hand", async () => {
    const own = { senderId: "u_1", state: "done" } as const;
    await seedAtStep(d1.client, "l_1", { ...own, claimedAt: NOW });
    await seedAtStep(d1.client, "l_2", { ...own, claimedAt: minutesFromNow(-60) });
    const hand: [string, Partial<Prisma.LeadMessageUncheckedCreateInput>][] = [
      ["h_1", { kind: "request" }],
      ["h_2", {}],
      ["h_3", { channel: "reply" }],
      ["h_4", { channel: "email" }],
      ["h_5", { kind: "answer" }],
      ["h_6", { state: "failed" }],
      ["h_7", { occurredAt: minutesFromNow(-60) }],
      ["h_8", { direction: "incoming" }],
    ];

    for (const [id, message] of hand) {
      await seedReady(d1.client, id);
      await seedMessageTo(d1.client, id, message);
    }

    await seedMessageTo(d1.client, "l_1", { kind: "request", leadStepId: "s_l_1" });
    const taken = await steps().listTaken(OWNER, minutesFromNow(-30));

    expect(taken.map(({ type }) => type).toSorted()).toEqual([
      "comment",
      "connect",
      "email",
      "message",
      "message",
      "visit",
    ]);
    expect(taken[0]?.at).toEqual(NOW);
  });

  it("counts what was done for whoever did it, also once somebody else sends", async () => {
    const since = minutesFromNow(-30);
    const ben = { ...OWNER, owner: "me_ben" };
    await seedUser(d1.client, "u_ben");
    await seedAccount(
      d1.client,
      "a_ben",
      { organizationId: "o_1", userId: "u_ben" },
      { providerUserId: ben.owner },
    );
    await seedAtStep(d1.client, "l_1", { claimedAt: NOW, senderId: "u_1", state: "done" });
    await changeSequence({ senderId: "u_ben" });
    await seedAtStep(d1.client, "l_2", {
      claimedAt: NOW,
      senderId: "u_ben",
      state: "doing",
      type: "follow",
    });

    await expect(steps().listTaken(OWNER, since)).resolves.toEqual([{ at: NOW, type: "visit" }]);
    await expect(steps().listTaken(ben, since)).resolves.toEqual([{ at: NOW, type: "follow" }]);
  });

  it("hands a step out once, and plans it anew only when nobody took it in time", async () => {
    await seedAtStep(d1.client, "l_1", { handedOutAt: null });
    await seedAtStep(d1.client, "l_2", { handedOutAt: null, state: "doing" });
    const dueAt = minutesFromNow(2);
    const handOut = async (minutes: number) =>
      steps().handOut(
        [
          { dueAt, id: "s_l_1" },
          { dueAt, id: "s_l_2" },
        ],
        { handedOutAt: minutesFromNow(minutes), staleBefore: minutesFromNow(minutes - 20) },
      );

    const both = await Promise.all([handOut(0), handOut(0)]);
    expect(both.flat()).toEqual(["s_l_1"]);
    await expect(read()).resolves.toMatchObject({ dueAt, handedOutAt: NOW });

    const later = [{ dueAt: minutesFromNow(50), id: "s_l_1" }];
    await steps().plan(later, minutesFromNow(-20));
    await expect(read()).resolves.toMatchObject({ dueAt });
    await steps().plan(later, NOW);
    await expect(read()).resolves.toMatchObject({
      dueAt: minutesFromNow(50),
      handedOutAt: null,
    });
    await expect(handOut(20)).resolves.toEqual(["s_l_1"]);
  });

  it("neither plans nor hands out a step before its wait is over", async () => {
    const waitsUntil = minutesFromNow(60);
    await seedAtStep(d1.client, "l_1", { dueAt: waitsUntil, handedOutAt: null, waitsUntil });
    const early = [{ dueAt: minutesFromNow(59), id: "s_l_1" }];
    const handOut = { handedOutAt: NOW, staleBefore: minutesFromNow(-20) };

    await steps().plan(early, NOW);
    await expect(steps().handOut(early, handOut)).resolves.toEqual([]);
    await expect(read()).resolves.toMatchObject({ dueAt: waitsUntil, handedOutAt: null });

    await expect(steps().handOut([{ dueAt: waitsUntil, id: "s_l_1" }], handOut)).resolves.toEqual([
      "s_l_1",
    ]);
  });
});

describe("claiming a step", () => {
  it("succeeds once, and saves which post it is about", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedMessageTo(d1.client, "l_1", { occurredAt: minutesFromNow(-21), state: "sending" });

    const claims = await Promise.all(
      Array.from({ length: 6 }, async () => claim({ postId: "post_1" })),
    );

    expect(claims.filter(Boolean)).toHaveLength(1);
    await expect(read()).resolves.toMatchObject({
      claimedAt: NOW,
      postId: "post_1",
      senderId: "u_1",
      state: "doing",
    });
  });

  it.each<[string, () => Promise<unknown>]>([
    ["the sequence is paused", async () => changeSequence({ status: "paused" })],
    ["somebody edits the sequence", async () => changeSequence({ editingSince: NOW })],
    ["somebody else sends by now", async () => changeSequence({ senderId: null })],
    [
      "the lead is on another step",
      async () => d1.client.sequenceLead.updateMany({ data: { stepId: EMAIL_WITH_MESSAGE.id } }),
    ],
    ["the lead was hidden", async () => d1.client.lead.updateMany({ data: { status: "hidden" } })],
    ["the lead replied", async () => d1.client.lead.updateMany({ data: { status: "replied" } })],
    ["the lead moved to another campaign", async () => moveToSecondCampaign(d1.client, "l_1")],
    [
      "the account signed out",
      async () => d1.client.sendingAccount.updateMany({ data: { status: "disconnected" } }),
    ],
    [
      "the account was removed",
      async () => d1.client.sendingAccount.updateMany({ data: { connectedAt: null } }),
    ],
    ["the sender left the organization", async () => d1.client.organizationMember.deleteMany({})],
    [
      "somebody writes to the lead right now",
      async () => seedMessageTo(d1.client, "l_1", { state: "sending" }),
    ],
    [
      "nobody handed the step out",
      async () => d1.client.leadStep.updateMany({ data: { handedOutAt: null } }),
    ],
    [
      "the account came back only just now",
      async () => d1.client.leadStep.updateMany({ data: { heldSince: minutesFromNow(-9) } }),
    ],
    [
      "the step is planned for later",
      async () => d1.client.leadStep.updateMany({ data: { dueAt: minutesFromNow(1) } }),
    ],
  ])("fails when %s", async (_reason, happen) => {
    await seedAtStep(d1.client, "l_1");
    await happen();

    await expect(claim()).resolves.toBe(false);
    await expect(read()).resolves.toMatchObject({ claimedAt: null, state: "waiting" });
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "the lead replied to an earlier text",
      async () =>
        d1.client.leadStep.create({
          data: {
            answer: "replied",
            arrivedAt: NOW,
            campaignId: "p_1",
            dueAt: NOW,
            leadId: "l_1",
            state: "done",
            stepId: EMAIL_WITH_MESSAGE.id,
            type: "email",
            waitsUntil: NOW,
          },
        }),
    ],
    [
      "a member wrote to the lead",
      async () => seedMessageTo(d1.client, "l_1", { occurredAt: minutesFromNow(1) }),
    ],
  ])("fails for whoever %s", async (_reason, happen) => {
    await seedAtStep(d1.client, "l_1");
    await happen();
    await expect(claim({ claimedAt: minutesFromNow(30) })).resolves.toBe(false);
  });

  it("fails with the steps of another version", async () => {
    await seedAtStep(d1.client, "l_1");
    await expect(claim({ changeId: "older" })).resolves.toBe(false);
  });

  it("carries on beside a message of before the lead came in", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedMessageTo(d1.client, "l_1", { occurredAt: minutesFromNow(-60) });
    await expect(claim()).resolves.toBe(true);
  });

  it("fails for a text that was written before the lead's last answer", async () => {
    await seedAtStep(d1.client, "l_1");
    const incoming = { direction: "incoming", kind: "answer", state: "received" } as const;
    await seedMessageTo(d1.client, "l_1", { ...incoming, id: "in_1" });
    await seedMessageTo(d1.client, "l_1", {
      ...incoming,
      id: "in_2",
      isAutomatic: true,
      occurredAt: minutesFromNow(1),
    });

    await expect(claim({ text: { emailAddress: null, lastReplyId: null } })).resolves.toBe(false);
    await expect(claim({ text: { emailAddress: null, lastReplyId: "in_1" } })).resolves.toBe(true);
  });

  it("fails for an email to an address that an email came back from", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedMessageTo(d1.client, "l_1", {
      channel: "email",
      kind: "step",
      sendTo: "Tobin@Example.com",
      state: "bounced",
    });
    const text = { emailAddress: "tobin@example.com", lastReplyId: null };

    await expect(claim({ text })).resolves.toBe(false);
    await expect(claim({ text: { ...text, emailAddress: "t@example.com" } })).resolves.toBe(true);
  });

  it("saves what was written for it, and forgets that", async () => {
    await seedAtStep(d1.client, "l_1");
    const seen = { answer: null, claimedAt: null, id: "s_l_1", state: "waiting" } as const;

    await steps().change(seen, { words: WORDS });
    await expect(read()).resolves.toMatchObject({ words: WORDS });
    await steps().change(seen, { words: null });
    await expect(read()).resolves.toMatchObject({ words: null });
    await expect(read("gone")).resolves.toBeNull();
  });

  it("changes a step only from the state, answer and claim that were seen", async () => {
    await seedAtStep(d1.client, "l_1", { claimedAt: NOW, state: "done" });
    const seen = { answer: null, claimedAt: NOW, id: "s_l_1", state: "done" } as const;
    const earlier = { ...seen, claimedAt: minutesFromNow(-1) };

    await expect(steps().change(earlier, { tries: 1 })).resolves.toBe(false);

    await expect(steps().change({ ...seen, state: "doing" }, { tries: 1 })).resolves.toBe(false);
    await expect(steps().change(seen, { answer: "accepted" })).resolves.toBe(true);
    await expect(steps().change(seen, { answer: "expired" })).resolves.toBe(false);
    await expect(read()).resolves.toMatchObject({ answer: "accepted", tries: 0 });
  });
});

describe("whom a step reaches", () => {
  const PROFILE = "https://linkedin.com/in/tobin";
  const NOBODY = { emailAddress: null, personAddress: null, personId: null };

  async function seedRead(
    sendingAccountId = "a_1",
    data: Partial<Prisma.LeadConnectionUncheckedCreateInput> = {},
  ): Promise<void> {
    await d1.client.leadConnection.create({
      data: {
        address: PROFILE,
        leadId: "l_1",
        organizationId: "o_1",
        personId: "tobin",
        readAt: NOW,
        sendingAccountId,
        ...data,
      },
    });
  }

  it("is saved with its claim, and stays when the account that read them is gone", async () => {
    await seedAccount(
      d1.client,
      "a_mail",
      { organizationId: "o_1", userId: "u_1" },
      { kind: "email" },
    );
    await seedAtStep(d1.client, "l_1");
    await seedRead();
    await expect(read()).resolves.toMatchObject(NOBODY);
    await claim({
      personAddress: PROFILE,
      sendingAccountId: "a_mail",
      text: { emailAddress: "Tobin@Example.com", lastReplyId: null },
    });
    await d1.client.sendingAccount.delete({ where: { id: "a_1" } });

    await expect(read()).resolves.toMatchObject({
      emailAddress: "tobin@example.com",
      personAddress: PROFILE,
      personId: "tobin",
      senderId: "u_1",
    });
  });

  it("is forgotten when it is claimed again for somebody else", async () => {
    await seedAtStep(d1.client, "l_1", {
      emailAddress: "tobin@example.com",
      personAddress: PROFILE,
      personId: "tobin",
    });
    await claim();
    await expect(read()).resolves.toMatchObject(NOBODY);
  });

  it("is only a person whom the sender's own account found behind that very profile", async () => {
    await seedUser(d1.client, "u_ben");
    await seedAccount(d1.client, "a_ben", { organizationId: "o_1", userId: "u_ben" });
    await seedAtStep(d1.client, "l_1");
    await seedRead("a_ben");
    await seedRead("a_1", { address: "https://linkedin.com/in/somebody" });
    await claim({ personAddress: PROFILE });
    await steps().savePerson("l_1");
    await expect(read()).resolves.toMatchObject({ personAddress: PROFILE, personId: null });

    await d1.client.leadConnection.updateMany({
      data: { address: PROFILE, personId: null },
      where: { sendingAccountId: "a_1" },
    });
    await steps().savePerson("l_1");
    await expect(read()).resolves.toMatchObject({ personId: null });

    await d1.client.leadConnection.updateMany({
      data: { personId: "tobin" },
      where: { sendingAccountId: "a_1" },
    });
    await steps().savePerson("l_other");
    await expect(read()).resolves.toMatchObject({ personId: null });
    await steps().savePerson("l_1");
    await expect(read()).resolves.toMatchObject({ personId: "tobin" });
  });

  it.each<[Partial<Prisma.LeadStepUncheckedCreateInput>, boolean]>([
    [{ state: "waiting" }, false],
    [{ state: "skipped" }, false],
    [{ state: "known" }, false],
    [{ answer: "bounced", state: "done" }, false],
    [{ senderId: "u_ben", state: "done" }, false],
    [{ state: "doing" }, true],
    [{ answer: "expired", state: "done" }, true],
  ])("with %j is anybody at all: %s", async (step, isReached) => {
    await seedAtStep(d1.client, "l_1", { senderId: "u_1", ...step });
    await expect(steps().hasReached({ leadId: "l_1", senderId: "u_1" })).resolves.toBe(isReached);
    await expect(steps().hasReached({ leadId: "l_2", senderId: "u_1" })).resolves.toBe(false);
  });

  describe("and nobody has read yet", () => {
    const PAGE = {
      campaignId: "p_1",
      limit: 5,
      readBefore: minutesFromNow(-60),
      sendingAccountId: "a_1",
    };

    async function seedUnmet(
      leadId: string,
      step: Partial<Prisma.LeadStepUncheckedCreateInput> = {},
    ): Promise<void> {
      await seedAtStep(d1.client, leadId, {
        claimedAt: NOW,
        personAddress: PROFILE,
        senderId: "u_1",
        state: "done",
        type: "email",
        ...step,
      });
    }

    async function unmet(page: Partial<typeof PAGE> = {}): Promise<string[]> {
      return (await steps().listUnmet({ ...PAGE, ...page })).map(({ leadId }) => leadId);
    }

    it("is listed, whoever was reached first first", async () => {
      await seedUnmet("l_1");
      await seedUnmet("l_2", { claimedAt: minutesFromNow(-5) });

      await expect(steps().listUnmet(PAGE)).resolves.toEqual([
        { address: PROFILE, leadId: "l_2", leadStepId: "s_l_2" },
        { address: PROFILE, leadId: "l_1", leadStepId: "s_l_1" },
      ]);
      await expect(unmet({ limit: 1 })).resolves.toEqual(["l_2"]);
      await expect(unmet({ campaignId: "p_2" })).resolves.toEqual([]);
    });

    it.each<[string, () => Promise<unknown>]>([
      ["is known", async () => d1.client.leadStep.updateMany({ data: { personId: "tobin" } })],
      [
        "has no profile",
        async () => d1.client.leadStep.updateMany({ data: { personAddress: null } }),
      ],
      ["got nothing", async () => d1.client.leadStep.updateMany({ data: { state: "waiting" } })],
      [
        "got it from Ben",
        async () => d1.client.leadStep.updateMany({ data: { senderId: "u_ben" } }),
      ],
      ["is through", async () => d1.client.sequenceLead.updateMany({ data: { stepId: null } })],
      ["was rejected", async () => d1.client.lead.updateMany({ data: { status: "rejected" } })],
      ["couldn't be read just now", async () => seedRead("a_1", { personId: null })],
      [
        "left LinkedIn long ago",
        async () =>
          seedRead("a_1", {
            personId: null,
            readAt: minutesFromNow(-9000),
            relation: "unreachable",
          }),
      ],
      [
        "has another profile by now",
        async () => seedRead("a_1", { address: "https://linkedin.com/in/somebody" }),
      ],
    ])("isn't listed when somebody %s", async (_what, happen) => {
      await seedUnmet("l_1");
      await expect(unmet()).resolves.toEqual(["l_1"]);
      await happen();
      await expect(unmet()).resolves.toEqual([]);
    });

    it("is listed again a while after a failed read, and when somebody else found them", async () => {
      await seedUnmet("l_1");
      await seedRead("a_1", { personId: null, readAt: minutesFromNow(-61) });
      await expect(unmet()).resolves.toEqual(["l_1"]);
      await d1.client.leadConnection.updateMany({ data: { personId: "tobin", readAt: NOW } });
      await expect(unmet()).resolves.toEqual(["l_1"]);
    });
  });
});

describe("accepted invitations", () => {
  it("answers the Connect they belong to, even one whose result got lost", async () => {
    await seedInvitation("l_1", {}, { doneAt: null, state: "doing" });
    await seedInvitation("l_2");
    await seedInvitation("l_3", { acceptedAt: null, relation: "requested" });
    await seedInvitation("l_4", {}, { answer: "expired" });

    await expect(steps().saveAccepted({ campaignId: "p_1" })).resolves.toEqual(["p_1"]);
    await expect(steps().saveAccepted({ campaignId: "p_1" })).resolves.toEqual([]);

    await expect(read()).resolves.toMatchObject({
      answer: "accepted",
      answeredAt: minutesFromNow(30),
      doneAt: NOW,
      state: "done",
    });
    await expect(read("s_l_2")).resolves.toMatchObject({
      answer: "accepted",
      doneAt: minutesFromNow(1),
    });
    await expect(read("s_l_3")).resolves.toMatchObject({ answer: null });
    await expect(read("s_l_4")).resolves.toMatchObject({ answer: "expired" });
  });

  it("answers for one person at one account", async () => {
    await seedInvitation("l_1");
    await seedInvitation("l_2");
    const invited = { personId: "person_l_1", unipileAccountId: "acc_a_1" };

    await expect(
      steps().saveAccepted({ ...invited, unipileAccountId: "acc_other" }),
    ).resolves.toEqual([]);
    await expect(steps().saveAccepted(invited)).resolves.toEqual(["p_1"]);
    await expect(read("s_l_2")).resolves.toMatchObject({ answer: null });
  });

  it("doesn't count what a teammate's own invitation led to", async () => {
    await seedAccount(d1.client, "a_9", { organizationId: "o_1", userId: null });
    await seedInvitation("l_1", { sendingAccountId: "a_9" });

    await expect(steps().saveAccepted({ campaignId: "p_1" })).resolves.toEqual([]);
  });

  it("comes from the account that invited them, whoever sends by now", async () => {
    await seedUser(d1.client, "u_ben");
    await seedAccount(d1.client, "a_ben", { organizationId: "o_1", userId: "u_ben" });
    await seedInvitation("l_1");
    await seedInvitation("l_2", { sendingAccountId: "a_ben" });
    await seedMessageTo(d1.client, "l_2", {
      kind: "request",
      pressId: "press_of_ben",
      sendingAccountId: "a_ben",
    });
    await changeSequence({ senderId: "u_ben" });

    await expect(steps().saveAccepted({ campaignId: "p_1" })).resolves.toEqual(["p_1"]);
    await expect(read()).resolves.toMatchObject({ answer: "accepted" });
    await expect(read("s_l_2")).resolves.toMatchObject({ answer: null });
  });

  it("takes an acceptance that only showed when the invitation was to be withdrawn", async () => {
    await seedInvitation("l_1", { acceptedAt: null }, { answer: "expired" });
    await steps().acceptInvitation({ leadId: "l_1", stepId: VISIT.id }, NOW);

    await expect(read()).resolves.toMatchObject({ answer: "accepted", answeredAt: NOW });
  });
});

describe("texts of a sequence", () => {
  const EMAIL = { claimedAt: NOW, stepId: EMAIL_WITH_MESSAGE.id, type: "email" } as const;
  const STUCK = {
    answerDays: { [EMAIL_WITH_MESSAGE.id]: 7 },
    campaignId: "p_1",
    claimedUntil: NOW,
  };

  async function seedWritten(
    leadId: string,
    step: Partial<Prisma.LeadStepUncheckedCreateInput> = {},
    message: Partial<Prisma.LeadMessageUncheckedCreateInput> = {},
  ): Promise<string> {
    const leadStepId = await seedAtStep(d1.client, leadId, {
      ...EMAIL,
      doneAt: NOW,
      state: "done",
      ...step,
    });
    await seedMessageTo(d1.client, leadId, {
      channel: "email",
      kind: "step",
      leadStepId,
      ...message,
    });

    return leadStepId;
  }

  async function seedMessageStep(
    leadId: string,
    occurredAt: Date,
    answer: "expired" | null = null,
  ): Promise<string> {
    const { id } = await d1.client.leadStep.create({
      data: {
        answer,
        arrivedAt: NOW,
        campaignId: "p_1",
        claimedAt: occurredAt,
        dueAt: NOW,
        id: `m_${leadId}`,
        leadId,
        leftAt: answer === null ? null : NOW,
        state: "done",
        stepId: "0b0ad7ff-3c0f-4b7a-9f0e-0a4a3a3f1c09",
        type: "message",
        waitsUntil: NOW,
      },
    });
    await seedMessageTo(d1.client, leadId, { kind: "step", leadStepId: id, occurredAt });

    return id;
  }

  function reply(leadId: string, data: object = {}) {
    return {
      answeredAt: minutesFromNow(30),
      channel: "email",
      leadId,
      leadStepId: null,
      sentBefore: minutesFromNow(30),
      ...data,
    } as const;
  }

  it("that got cut off are what became of their message", async () => {
    const doing = { doneAt: null, state: "doing" } as const;
    await seedAtStep(d1.client, "uncalled", { ...EMAIL, state: "doing" });
    await seedWritten("sent", doing);
    await seedWritten("unsure", doing, { state: "unchecked" });
    await seedWritten("missing", doing, { state: "not_found" });
    await seedWritten("back", doing, { state: "bounced" });
    await seedWritten("fresh", { ...doing, claimedAt: minutesFromNow(1) });
    await seedAtStep(d1.client, "visits", { claimedAt: NOW, state: "doing" });

    await steps().settleStuck(STUCK);
    await expect(read("s_sent")).resolves.toMatchObject({ state: "doing" });
    await steps().settleStuckTexts(STUCK, minutesFromNow(20));

    const answerBy = minutesFromNow(10_080);
    await expect(read("s_uncalled")).resolves.toMatchObject({
      answerBy: null,
      answerDays: null,
      claimedAt: null,
      doneAt: null,
      handedOutAt: null,
      state: "waiting",
    });
    await expect(read("s_sent")).resolves.toMatchObject({
      answerBy,
      answerDays: 7,
      doneAt: NOW,
      state: "done",
    });
    await expect(read("s_unsure")).resolves.toMatchObject({
      answerBy,
      answer: null,
      state: "done",
    });
    await expect(read("s_missing")).resolves.toMatchObject({
      answerBy: null,
      answerDays: null,
      skippedFor: "not_sent",
      state: "skipped",
    });
    await expect(read("s_back")).resolves.toMatchObject({
      answer: "bounced",
      answeredAt: minutesFromNow(20),
      state: "done",
    });
    await expect(read("s_fresh")).resolves.toMatchObject({ state: "doing" });
  });

  it("expire without a reply in time, for the types that are asked for", async () => {
    await seedWritten("late", { answerBy: NOW });
    await seedWritten("patient", { answerBy: minutesFromNow(1) });
    await seedWritten("moved", { answerBy: NOW });
    await d1.client.sequenceLead.update({ where: { leadId: "moved" }, data: { stepId: VISIT.id } });
    const page = { before: NOW, campaignId: "p_1" };

    await steps().expireTexts(page, ["message", "connect"]);
    await expect(read("s_late")).resolves.toMatchObject({ answer: null });
    await steps().expireTexts(page, ["email"]);

    await expect(read("s_late")).resolves.toMatchObject({ answer: "expired", answeredAt: NOW });
    await expect(read("s_patient")).resolves.toMatchObject({ answer: null });
    await expect(read("s_moved")).resolves.toMatchObject({ answer: null });
  });

  it("don't expire while the account is signed out", async () => {
    await seedWritten("late", { answerBy: NOW, heldSince: NOW });
    await steps().expireTexts({ before: NOW, campaignId: "p_1" }, ["email"]);
    await expect(read("s_late")).resolves.toMatchObject({ answer: null });
  });

  it("take a reply for the one that was answered, else for the last on its channel", async () => {
    await seedWritten("l_1", { answer: "expired", leftAt: NOW });
    const message = await seedMessageStep("l_1", minutesFromNow(5));
    const before = minutesFromNow(2);

    await expect(steps().saveReply(reply("l_1", { channel: "direct" }))).resolves.toBe("p_1");
    await expect(read(message)).resolves.toMatchObject({ answer: "replied" });
    await expect(read()).resolves.toMatchObject({ answer: "expired" });

    await steps().saveReply(reply("l_1"));
    await expect(read()).resolves.toMatchObject({
      answer: "replied",
      answeredAt: minutesFromNow(30),
      leftAt: null,
    });

    await seedWritten("l_2");
    const named = await seedMessageStep("l_2", minutesFromNow(5));
    await steps().saveReply(reply("l_2", { leadStepId: named }));
    await expect(read(named)).resolves.toMatchObject({ answer: "replied" });

    await seedWritten("l_3");
    await seedMessageStep("l_3", minutesFromNow(5));
    await steps().saveReply(reply("l_3", { channel: "direct", sentBefore: before }));
    await expect(read("s_l_3")).resolves.toMatchObject({ answer: "replied" });
  });

  it("take no reply that came before them, or to one that never arrived", async () => {
    await seedWritten("l_1", {}, { occurredAt: minutesFromNow(60) });
    await seedWritten("l_2", { state: "skipped" }, { state: "not_found" });
    await seedReady(d1.client, "l_3");

    for (const leadId of ["l_1", "l_2", "l_3"]) {
      await expect(steps().saveReply(reply(leadId))).resolves.toBeNull();
    }
  });

  it("take no reply for one that came back, unless it is the one that was answered", async () => {
    const back = await seedWritten("l_1", { answer: "bounced" }, { state: "bounced" });

    await expect(steps().saveReply(reply("l_1", { channel: "direct" }))).resolves.toBeNull();
    await expect(steps().saveReply(reply("l_1", { leadStepId: back }))).resolves.toBe("p_1");
  });

  it("take the first reply only, and one to a text whose job hasn't come back", async () => {
    await seedWritten("l_1", { doneAt: null, state: "doing" });
    await steps().saveReply(reply("l_1"));
    await expect(read()).resolves.toMatchObject({ answer: "replied", doneAt: NOW, state: "done" });

    await d1.client.leadStep.updateMany({ data: { leftAt: NOW } });
    await expect(steps().saveReply(reply("l_1", { answeredAt: minutesFromNow(90) }))).resolves.toBe(
      "p_1",
    );
    await expect(read()).resolves.toMatchObject({
      answeredAt: minutesFromNow(30),
      leftAt: NOW,
    });
  });

  it("come back once, and not after a reply", async () => {
    const back = await seedWritten("l_1", { answer: "expired" });
    const replied = await seedWritten("l_2", { answer: "replied" });

    await expect(steps().saveBounce(back, NOW)).resolves.toBe("p_1");
    await expect(steps().saveBounce(back, NOW)).resolves.toBeNull();
    await expect(steps().saveBounce(replied, NOW)).resolves.toBeNull();
    await expect(read()).resolves.toMatchObject({ answer: "bounced", answeredAt: NOW });
  });

  it("name the posts a lead got a comment on, or may have got one", async () => {
    const comment = { stepId: EMAIL_WITH_MESSAGE.id, type: "comment" } as const;
    await seedAtStep(d1.client, "l_1", { ...comment, postId: "post_1", state: "done" });
    await seedAtStep(d1.client, "l_2", { ...comment, postId: "post_2", state: "skipped" });
    await seedAtStep(d1.client, "l_3", { postId: "post_3", state: "done", type: "like" });

    await expect(steps().listCommentedPosts("l_1")).resolves.toEqual(["post_1"]);
    await expect(steps().listCommentedPosts("l_2")).resolves.toEqual([]);
    await expect(steps().listCommentedPosts("l_3")).resolves.toEqual([]);
  });

  it("list whose lead still has to move, the latest reply last", async () => {
    const answered = { answer: "replied", answeredAt: minutesFromNow(5) } as const;
    await seedWritten("l_1", answered);
    await seedWritten("l_2", { ...answered, answeredAt: NOW });
    await seedWritten("moved", { ...answered, leftAt: NOW });
    await seedWritten("stopped", answered);
    await d1.client.sequenceLead.update({
      where: { leadId: "stopped" },
      data: { outcome: "stopped", stepId: null },
    });
    await seedWritten("taken", answered);
    await seedMessageTo(d1.client, "taken", { kind: "answer" });

    const replies = await steps().listReplied({ campaignId: "p_1", limit: 10 });
    expect(replies).toEqual([
      { id: "s_l_2", leadId: "l_2", stepId: EMAIL_WITH_MESSAGE.id },
      { id: "s_l_1", leadId: "l_1", stepId: EMAIL_WITH_MESSAGE.id },
    ]);
  });

  it("close the way of a lead who moved to where the reply took them, and of no one else", async () => {
    const replied = await seedWritten("l_1", { answer: "replied" });
    const other = await seedMessageStep("l_1", NOW);
    const behind = await seedWritten("l_2", { answer: "replied" });
    const place = { endLine: null, stepId: VISIT.id };
    await d1.client.sequenceLead.update({ where: { leadId: "l_1" }, data: { stepId: VISIT.id } });

    await steps().closeReplied(
      [replied, behind],
      [
        { ...place, leadId: "l_1" },
        { ...place, leadId: "l_2" },
      ],
      NOW,
    );

    await expect(read(replied)).resolves.toMatchObject({ leftAt: NOW });
    await expect(read(other)).resolves.toMatchObject({ leftAt: NOW });
    await expect(read(behind)).resolves.toMatchObject({ leftAt: null });
  });

  it("keep a reply open that came in while the lead moved for another", async () => {
    const replied = await seedWritten("l_1", { answer: "replied" });
    const newer = await seedMessageStep("l_1", NOW);
    await d1.client.leadStep.update({ where: { id: newer }, data: { answer: "replied" } });
    await d1.client.sequenceLead.update({ where: { leadId: "l_1" }, data: { stepId: VISIT.id } });

    await steps().closeReplied(
      [replied],
      [{ endLine: null, leadId: "l_1", stepId: VISIT.id }],
      NOW,
    );

    await expect(read(replied)).resolves.toMatchObject({ leftAt: NOW });
    await expect(read(newer)).resolves.toMatchObject({ leftAt: null });
  });
});
