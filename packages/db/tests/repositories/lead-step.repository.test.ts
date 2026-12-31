import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type LeadArrival,
  type LeadStep,
  LeadStepRepository,
} from "../../src/repositories/lead-step.repository.js";
import type { RunningSteps } from "../../src/repositories/running-sequence.js";
import { seedLead } from "../helpers/d1-fixtures.js";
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

const OWNER = { kind: "linkedin", owner: "me_1" } as const;
const WAIT = { kind: "random", max: 3, min: 2, n: 2, unit: "days" } as const;
const CLAIM = {
  claimedAt: NOW,
  handsFreeSince: minutesFromNow(-20),
  id: "s_l_1",
  leadStatuses: ["ready", "contacted"],
  postId: null,
  sendingAccountId: "a_1",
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
    await steps().leave(older, [id], NOW);
    await expect(d1.client.leadStep.count()).resolves.toBe(1);
    await expect(read()).resolves.toMatchObject({ leftAt: null });

    await steps().leave(sequence, [id], NOW);
    await expect(read()).resolves.toMatchObject({ leftAt: NOW });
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

  it("lists what is due, or without an answer in time", async () => {
    await seedAtStep(d1.client, "due");
    await seedAtStep(d1.client, "later", { dueAt: minutesFromNow(1) });
    await seedAtStep(d1.client, "follows", { type: "follow" });
    await seedAtStep(d1.client, "expired", { answerBy: NOW, state: "done" });
    await seedAtStep(d1.client, "patient", { answerBy: minutesFromNow(1), state: "done" });
    await seedAtStep(d1.client, "stopped", { answerBy: NOW, state: "done" });
    await d1.client.sequenceLead.update({ where: { leadId: "stopped" }, data: { stepId: null } });
    const page = { ...campaign, before: NOW };

    await expect(steps().listDue(page, ["visit"])).resolves.toEqual([
      { id: "s_due", leadId: "due" },
    ]);
    const unanswered = await steps().listUnanswered(page);
    expect(unanswered.map(({ leadId }) => leadId)).toEqual(["expired"]);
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
      doneAt: NOW,
      state: "done",
    });
    await expect(read("s_asks")).resolves.toMatchObject({
      answerBy: minutesFromNow(10_080),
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
    await seedAtStep(d1.client, "l_1", { claimedAt: NOW, state: "done" });
    await seedAtStep(d1.client, "l_2", { claimedAt: minutesFromNow(-60), state: "done" });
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
      "visit",
    ]);
    expect(taken[0]?.at).toEqual(NOW);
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
      Array.from({ length: 6 }, async () => steps().claim({ ...CLAIM, postId: "post_1" })),
    );

    expect(claims.filter(Boolean)).toHaveLength(1);
    await expect(read()).resolves.toMatchObject({
      claimedAt: NOW,
      postId: "post_1",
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
      "the step is planned for later",
      async () => d1.client.leadStep.updateMany({ data: { dueAt: minutesFromNow(1) } }),
    ],
  ])("fails when %s", async (_reason, happen) => {
    await seedAtStep(d1.client, "l_1");
    await happen();

    await expect(steps().claim(CLAIM)).resolves.toBe(false);
    await expect(read()).resolves.toMatchObject({ claimedAt: null, state: "waiting" });
  });

  it("changes a step only from the state and answer that were seen", async () => {
    await seedAtStep(d1.client, "l_1", { state: "done" });
    const seen = { answer: null, id: "s_l_1", state: "done" } as const;

    await expect(steps().change({ ...seen, state: "doing" }, { tries: 1 })).resolves.toBe(false);
    await expect(steps().change(seen, { answer: "accepted" })).resolves.toBe(true);
    await expect(steps().change(seen, { answer: "expired" })).resolves.toBe(false);
    await expect(read()).resolves.toMatchObject({ answer: "accepted", tries: 0 });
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

  it("takes an acceptance that only showed when the invitation was to be withdrawn", async () => {
    await seedInvitation("l_1", { acceptedAt: null }, { answer: "expired" });
    await steps().acceptInvitation({ leadId: "l_1", stepId: VISIT.id }, NOW);

    await expect(read()).resolves.toMatchObject({ answer: "accepted", answeredAt: NOW });
  });
});
