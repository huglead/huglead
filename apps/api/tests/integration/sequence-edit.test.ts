import { prisma, repositories } from "@huglead/db";
import { errors, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { ROOT_LINE, updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sequenceConstants } from "../../src/engine/sequences/constants.js";
import { sequencePeopleService } from "../../src/services/index.js";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import {
  changeSteps,
  editTo,
  endEdit,
  sequenceNow,
  startEdit,
} from "../helpers/sequence-editing.js";
import { expectEverybodyCountedOnce } from "../helpers/sequence-people.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  deliverEvent,
  emailsTo,
  lastEmailTo,
  openTextWorld,
  ownText,
  replyByEmail,
  replyInChat,
  runSteps,
  textsTo,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  acceptInvitation,
  actsOf,
  actsOn,
  bringLead,
  closeSequenceWorld,
  placeOf,
  startSequence,
  stepOf,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { campaignSequence, leadStep, sequenceLead } = repositories;
const AT_THE_END = { endLine: ROOT_LINE, outcome: "done", stepId: null };

let world: TextWorld;

/** A visit right away, and a Follow a day later. */
function visitThenFollow(): { followId: string; steps: SequenceStep[] } {
  const { id: followId, steps } = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(1) });
  return { followId, steps };
}

/** An invitation with a day to answer it, or a message with one. */
function asking(type: "connect" | "message"): { askedId: string; steps: SequenceStep[] } {
  const before = type === "message" ? stepsRightAway("connect") : [];
  const { id: askedId, steps } = addStep(before, type);
  return { askedId, steps: updateStep(steps, askedId, { within: 1 }) };
}

async function bringLeads(count: number): Promise<LinkedinLead[]> {
  const leads: LinkedinLead[] = [];

  for (let brought = 0; brought < count; brought += 1) {
    leads.push(await bringLead(world));
  }

  return leads;
}

/** Leads who did their only step, which was a visit. */
async function bringFinished(count: number): Promise<{
  leads: LinkedinLead[];
  steps: SequenceStep[];
}> {
  const leads = await bringLeads(count);
  const steps = stepsRightAway("visit");
  await runSteps(world, steps);

  for (const to of leads) {
    await expect(placeOf(to)).resolves.toEqual(AT_THE_END);
  }

  return { leads, steps };
}

/** Lets Done find the leads who had finished one at a time. */
function findOneAtATime() {
  const listBeforeNewSteps = sequenceLead.listBeforeNewSteps.bind(sequenceLead);
  return vi
    .spyOn(sequenceLead, "listBeforeNewSteps")
    .mockImplementation(async (page) => listBeforeNewSteps({ ...page, limit: 1 }));
}

async function expectEverybodyVisitedAndLiked(leads: readonly LinkedinLead[]): Promise<void> {
  await world.clock.pass(time.THIRTY_MINUTES);

  for (const { person } of leads) {
    expect(actsOn(world, person)).toEqual(["visit", "like"]);
  }

  await expectEverybodyCountedOnce(world);
}

beforeEach(async () => {
  world = await openTextWorld();
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("while somebody edits the steps (integration)", () => {
  it("nothing goes out, and what is overdue afterwards goes out at the normal pace", async () => {
    const leads = await bringLeads(3);
    const { steps } = visitThenFollow();
    await runSteps(world, steps);
    await startEdit(world);
    const later = await bringLead(world);
    await world.clock.pass(3 * time.ONE_DAY, 6 * time.ONE_HOUR);
    expect(actsOf(world.unipile, "follow")).toEqual([]);
    expect(actsOn(world, later.person)).toEqual([]);

    await expect(endEdit(world)).resolves.toMatchObject({ isEditing: false, status: "running" });
    await world.clock.deliverDue();
    await world.clock.pass(time.THIRTY_MINUTES);

    const follows = actsOf(world.unipile, "follow").map(({ at }) => at);
    expect(follows).toHaveLength(leads.length);

    for (const [index, at] of follows.slice(1).entries()) {
      expect(at - (follows[index] ?? at)).toBeGreaterThanOrEqual(sequenceConstants.paceMs);
    }

    expect(actsOn(world, later.person)).toEqual(["visit"]);
  });

  it("a job that the queue brings late does nothing", async () => {
    const to = await bringLead(world);
    await startSequence(world, stepsRightAway("visit"));
    await startEdit(world);
    expect(world.clock.jobs).toMatchObject([{ type: "sequence.step" }]);
    await world.clock.deliverDue();
    expect(actsOn(world, to.person)).toEqual([]);

    await endEdit(world);
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("stays paused when it was paused", async () => {
    const { leads, steps } = await bringFinished(1);
    await switchSequence(world, "paused");

    await expect(editTo(world, addStep(steps, "like").steps)).resolves.toMatchObject({
      isEditing: false,
      status: "paused",
    });
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOf(world.unipile, "like")).toEqual([]);

    await switchSequence(world, "running");
    await expectEverybodyVisitedAndLiked(leads);
  });

  it("an acceptance counts, and takes the lead on with the new steps", async () => {
    const to = await bringLead(world);
    const { askedId, steps } = asking("connect");
    await runSteps(world, steps);
    await startEdit(world);
    await acceptInvitation(world, to);
    await world.clock.pass(time.THIRTY_MINUTES);
    await expect(placeOf(to)).resolves.toMatchObject({ stepId: askedId });

    await changeSteps(world, addStep(steps, "visit").steps);
    await endEdit(world);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["connect", "visit"]);
  });

  it("a reply counts, and takes the lead on with the new steps behind it", async () => {
    const to = await bringTextLead(world);
    const { askedId, steps } = asking("message");
    await runSteps(world, addStep(steps, "email").steps);
    await startEdit(world);
    await replyInChat(world, to);
    await changeSteps(
      world,
      addStep(addStep(steps, "email").steps, "visit", { line: askedId }).steps,
    );
    await world.clock.pass(2 * time.ONE_DAY, 6 * time.ONE_HOUR);
    expect(actsOn(world, to.person)).toEqual([]);

    await endEdit(world);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    expect(emailsTo(world, to)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: askedId, outcome: "replied" });
  });

  it("a run that still has the old steps takes nobody off a new one behind a reply", async () => {
    const to = await bringTextLead(world);
    const { askedId, steps } = asking("message");
    await runSteps(world, steps);
    const answering = { line: askedId, wait: waitOf(1, "hours") };
    const { id: visitId, steps: longer } = addStep(steps, "visit", answering);
    const stop = sequenceLead.stop.bind(sequenceLead);
    vi.spyOn(sequenceLead, "stop").mockImplementationOnce(async (...args) => {
      await startEdit(world);
      await replyInChat(world, to);
      await changeSteps(world, longer);
      await endEdit(world);
      await expect(placeOf(to)).resolves.toMatchObject({ stepId: visitId });
      return stop(...args);
    });
    await world.clock.runCron();

    await expect(placeOf(to)).resolves.toMatchObject({ stepId: visitId });
    await world.clock.pass(2 * time.ONE_HOUR, time.THIRTY_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("an email that comes back counts, and takes the lead on with the new steps", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = addStep([], "email");
    await runSteps(world, steps);
    await startEdit(world);
    await deliverEvent(world, world.unipile.bounce(lastEmailTo(world, to)));
    await expect(placeOf(to)).resolves.toMatchObject({ stepId: id });

    await changeSteps(world, addStep(steps, "visit").steps);
    await endEdit(world);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });
}, 60_000);

describe("whoever waits for a step when the edit is over (integration)", () => {
  it.each([
    { hours: 3, passedHours: 1, wait: waitOf(3, "hours"), what: "a shorter wait" },
    { hours: 72, passedHours: 1, wait: waitOf(3), what: "a longer wait" },
    { hours: 5, passedHours: 5, wait: waitOf(2, "hours"), what: "a wait that is over by now" },
  ])(
    "counts $what from when they came to it, never into the past",
    async ({ hours, passedHours, wait }) => {
      const to = await bringLead(world);
      const { followId, steps } = visitThenFollow();
      await runSteps(world, steps, time.TEN_MINUTES);
      const { arrivedAt } = await stepOf(to, followId);
      vi.setSystemTime(arrivedAt.getTime() + passedHours * time.ONE_HOUR);
      await editTo(world, updateStep(steps, followId, { wait }));

      const { dueAt } = await stepOf(to, followId);
      expect(dueAt.getTime() - arrivedAt.getTime()).toBe(hours * time.ONE_HOUR);
      await world.clock.deliverDue();
      await world.clock.pass(3 * time.ONE_DAY, time.ONE_HOUR);

      const [followedAt = 0] = actsOf(world.unipile, "follow").map(({ at }) => at);
      expect(followedAt).toBeGreaterThanOrEqual(dueAt.getTime());
      expect(followedAt).toBeLessThan(dueAt.getTime() + 2 * time.ONE_HOUR);
    },
  );

  it("keeps their time when the wait is the same, also a random one", async () => {
    const leads = await bringLeads(3);
    const random = { ...waitOf(2), kind: "random" as const, max: 9 };
    const { id: followId, steps } = addStep(stepsRightAway("visit"), "follow", { wait: random });
    await runSteps(world, steps);
    const timesNow = async () =>
      Promise.all(leads.map(async (to) => (await stepOf(to, followId)).dueAt));
    const before = await timesNow();
    await world.clock.pass(time.ONE_HOUR);
    const longer = addStep(steps, "like").steps;
    await editTo(world, updateStep(longer, idAt(longer, 0), { wait: waitOf(2) }));

    await expect(timesNow()).resolves.toEqual(before);
  });

  it.each(["connect", "message"] as const)(
    "has as many days to answer a %s as it says now",
    async (type) => {
      const to = await bringTextLead(world, {
        distance: type === "message" ? "FIRST_DEGREE" : "SECOND_DEGREE",
      });
      const { askedId, steps } = asking(type);
      const { id: visitId, steps: longer } = addStep(steps, "visit");
      await runSteps(world, longer);
      const { answerBy: before } = await stepOf(to, askedId);
      const daysFromBefore = (days: number) =>
        new Date((before?.getTime() ?? 0) + days * time.ONE_DAY);
      await editTo(world, updateStep(longer, askedId, { within: 4 }));
      await expect(stepOf(to, askedId)).resolves.toMatchObject({ answerBy: daysFromBefore(3) });

      await world.clock.pass(3 * time.ONE_DAY, 6 * time.ONE_HOUR);
      await expect(placeOf(to)).resolves.toMatchObject({ stepId: askedId });

      if (type === "message") {
        await editTo(world, updateStep(longer, askedId, { within: 2 }));
        await world.clock.pass(time.THIRTY_MINUTES);
        await expect(stepOf(to, askedId)).resolves.toMatchObject({
          answer: "expired",
          answerBy: daysFromBefore(1),
        });
        await expect(stepOf(to, visitId)).resolves.toMatchObject({ state: "done" });
      }
    },
  );

  it.each([
    { finishes: "before Done", isDone: false },
    { finishes: "after Done", isDone: true },
  ])(
    "has the new days although the invitation was under way at Edit and ends $finishes",
    async ({ isDone }) => {
      const to = await bringLead(world);
      const { askedId, steps } = asking("connect");
      const changed = updateStep(steps, askedId, { within: 5 });
      const change = leadStep.change.bind(leadStep);
      vi.spyOn(leadStep, "change").mockImplementationOnce(async (...args) => {
        await startEdit(world);
        await changeSteps(world, changed);

        if (isDone) {
          await endEdit(world);
        }

        return change(...args);
      });
      await startSequence(world, steps);
      await world.clock.deliverDue();
      const { answerBy, state } = await stepOf(to, askedId);
      expect(state).toBe("done");

      if (!isDone) {
        await endEdit(world);
      }

      await world.clock.pass(time.TEN_MINUTES);
      const { answerBy: after } = await stepOf(to, askedId);
      expect(after?.getTime()).toBe((answerBy?.getTime() ?? 0) + 4 * time.ONE_DAY);
      expect(actsOn(world, to.person)).toEqual(["connect"]);
    },
  );

  it("gets the words of the changed step, while the words of another stay", async () => {
    const to = await bringTextLead(world);
    const { id, steps } = addStep([], "email");
    const writeAhead = async (all: readonly SequenceStep[]): Promise<void> => {
      await startSequence(world, all);
      await world.clock.deliverDue();
      await expect(stepOf(to, id)).resolves.toMatchObject({
        state: "waiting",
        words: { text: "Text 1 about invoices.\n\nAda" },
      });
    };
    await writeAhead(steps);
    await editTo(world, addStep(steps, "visit").steps);
    await expect(stepOf(to, id)).resolves.toMatchObject({
      words: { text: "Text 1 about invoices.\n\nAda" },
    });

    await editTo(world, ownText(steps, id, "How do you invoice?", { subject: "Invoices" }));
    await world.clock.deliverDue();
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(world.writer.calls).toHaveLength(1);
    expect(textsTo(world, to)).toMatchObject([
      { subject: "Invoices", text: expect.stringContaining("How do you invoice?") },
    ]);
  });
}, 60_000);

describe("whoever had finished when the edit is over (integration)", () => {
  it("goes on with the new step, but nobody who replied or was stopped", async () => {
    const [finished, replied, stopped] = [
      await bringTextLead(world),
      await bringTextLead(world),
      await bringTextLead(world),
    ];
    const { id, steps } = addStep(stepsRightAway("visit"), "email");
    const all = updateStep(steps, id, { within: 1 });
    await runSteps(world, all);
    const { id: leadId, organizationId } = stopped.lead;
    await sequencePeopleService.setStopped({ isStopped: true, leadId, organizationId });
    await replyByEmail(world, replied);
    await world.clock.pass(time.ONE_DAY + 2 * time.ONE_HOUR, time.ONE_HOUR);
    const placesNow = async () => Promise.all([replied, stopped].map(placeOf));
    const before = await placesNow();
    expect(before).toMatchObject([{ outcome: "replied" }, { outcome: "stopped" }]);
    await expect(placeOf(finished)).resolves.toMatchObject({ outcome: "quiet" });

    await editTo(world, addStep(all, "like").steps);
    await world.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, finished.person)).toEqual(["visit", "like"]);
    expect(actsOn(world, replied.person)).toEqual(["visit"]);
    expect(actsOn(world, stopped.person)).toEqual(["visit"]);
    await expect(placesNow()).resolves.toEqual(before);
    await expectEverybodyCountedOnce(world);
  });

  it("goes on at the end of their own path, after the wait of the new step", async () => {
    const [yes, no] = [await bringLead(world), await bringLead(world)];
    const { askedId, steps } = asking("connect");
    const withdrawing = addStep(steps, "withdraw", { line: askedId }).steps;
    await runSteps(world, withdrawing);
    await acceptInvitation(world, yes);
    await world.clock.pass(time.ONE_DAY + 2 * time.ONE_HOUR, time.THIRTY_MINUTES);
    const added = addStep(withdrawing, "follow", { line: askedId, wait: waitOf(1, "hours") });
    await editTo(world, added.steps);
    await expect(placeOf(no)).resolves.toMatchObject({ stepId: added.id });
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOf(world.unipile, "follow")).toEqual([]);

    await world.clock.pass(time.ONE_HOUR);
    expect(actsOf(world.unipile, "follow")).toMatchObject([{ personId: no.person.id }]);
    await expect(placeOf(yes)).resolves.toEqual(AT_THE_END);
  });

  it("goes on, however many there are, and although two people are done at once", async () => {
    const { leads, steps } = await bringFinished(3);
    findOneAtATime();
    await startEdit(world);
    await changeSteps(world, addStep(steps, "like").steps);

    await Promise.all([endEdit(world), endEdit(world)]);

    await expectEverybodyVisitedAndLiked(leads);
  });

  it("goes on also when somebody else took the first of them along", async () => {
    const { leads, steps } = await bringFinished(3);
    findOneAtATime();
    const goOn = sequenceLead.goOn.bind(sequenceLead);
    vi.spyOn(sequenceLead, "goOn").mockImplementationOnce(async (...args) => {
      await expect(goOn(...args)).resolves.toBe(1);
      return goOn(...args);
    });

    await editTo(world, addStep(steps, "like").steps);
    await expectEverybodyVisitedAndLiked(leads);
  });

  it("waits for the next Done when somebody changes the steps meanwhile", async () => {
    const { leads, steps } = await bringFinished(3);
    const { id: likeId, steps: longer } = addStep(steps, "like");
    const pages = findOneAtATime();
    const goOn = sequenceLead.goOn.bind(sequenceLead);
    vi.spyOn(sequenceLead, "goOn").mockImplementationOnce(async (...args) => {
      await changeSteps(world, addStep(longer, "follow").steps);
      return goOn(...args);
    });

    await expect(editTo(world, longer)).rejects.toThrow(errors.SEQUENCE_CHANGED);
    expect(pages).toHaveBeenCalledOnce();
    await expect(sequenceNow(world)).resolves.toMatchObject({
      isEditing: true,
      passed: [idAt(steps, 0), likeId],
    });
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOf(world.unipile, "like")).toEqual([]);

    await endEdit(world);
    await world.clock.pass(time.THIRTY_MINUTES);

    for (const { person } of leads) {
      expect(actsOn(world, person)).toEqual(["visit", "like", "follow"]);
    }
  });

  it.each([
    { breakOff: () => vi.spyOn(leadStep, "changeWaits"), step: "the waits" },
    { breakOff: () => vi.spyOn(leadStep, "changeAnswerDays"), step: "the days to answer" },
    { breakOff: () => vi.spyOn(leadStep, "create"), step: "the new steps" },
    { breakOff: () => vi.spyOn(sequenceLead, "goOn"), step: "the places" },
    { breakOff: () => vi.spyOn(campaignSequence, "finishEditing"), step: "the end" },
  ])("goes on once although Done broke off before $step were written", async ({ breakOff }) => {
    const { leads, steps } = await bringFinished(2);
    await startEdit(world);
    await changeSteps(world, addStep(steps, "like").steps);
    breakOff().mockRejectedValueOnce(new Error("cut off"));

    await expect(endEdit(world)).rejects.toThrow("cut off");
    await world.clock.pass(time.THIRTY_MINUTES);
    expect(actsOf(world.unipile, "like")).toEqual([]);
    await expect(sequenceNow(world)).resolves.toMatchObject({ isEditing: true });

    await endEdit(world);
    await expectEverybodyVisitedAndLiked(leads);
  });
}, 60_000);
