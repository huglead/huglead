import type { SequencePeopleGroup } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import type { RunningSteps } from "../../src/repositories/running-sequence.js";
import { SequenceLeadRepository } from "../../src/repositories/sequence-lead.repository.js";
import {
  type PeoplePlace,
  SequencePeopleRepository,
} from "../../src/repositories/sequence-people.repository.js";
import { seedLead, seedOrganization, seedProduct } from "../helpers/d1-fixtures.js";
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
const PROPERTY_TIMEOUT_MS = 120_000;
const EMAIL = EMAIL_WITH_MESSAGE.id;
const INVITE = "invite";

let sequence: RunningSteps;

function people(): SequencePeopleRepository {
  return new SequencePeopleRepository(d1.client);
}

function leads(): SequenceLeadRepository {
  return new SequenceLeadRepository(d1.client);
}

async function place(
  leadId: string,
  data: Partial<Prisma.SequenceLeadUncheckedCreateInput>,
): Promise<void> {
  await d1.client.sequenceLead.update({ data: { stepId: null, ...data }, where: { leadId } });
}

async function addStep(
  leadId: string,
  stepId: string,
  data: Partial<Prisma.LeadStepUncheckedCreateInput>,
): Promise<void> {
  await d1.client.leadStep.create({
    data: {
      arrivedAt: NOW,
      campaignId: "p_1",
      dueAt: NOW,
      leadId,
      stepId,
      type: "connect",
      waitsUntil: NOW,
      ...data,
    },
  });
}

async function listed(
  at: PeoplePlace,
  page: Partial<{ group: SequencePeopleGroup; limit: number; skip: number }> = {},
): Promise<[SequencePeopleGroup, string, number][]> {
  const rows = await people().listPage({
    campaignId: "p_1",
    group: null,
    limit: 10,
    place: at,
    skip: 0,
    ...page,
  });

  return rows.map(({ count, group, leadId }) => [group, leadId, count]);
}

beforeEach(async () => {
  sequence = await seedRunning(d1.client, "1");
});

describe("how many are where", () => {
  it("counts who stands, who finished and who was stopped, and the answers of who wasn't", async () => {
    for (const leadId of ["on", "asked", "ended", "stopped"]) {
      await seedAtStep(d1.client, leadId);
      await addStep(leadId, INVITE, { answer: "accepted", state: "done" });
    }

    await seedAtStep(d1.client, "late");
    await addStep("late", INVITE, { answer: "expired", state: "done" });
    await seedAtStep(d1.client, "known");
    await addStep("known", INVITE, { state: "known" });
    await seedAtStep(d1.client, "refused");
    await addStep("refused", INVITE, { state: "skipped" });
    await seedAtStep(d1.client, "invited");
    await addStep("invited", INVITE, { state: "done" });
    await place("ended", { endLine: "root", outcome: "done" });
    await place("stopped", { outcome: "stopped", stoppedStepId: VISIT.id });

    const counts = await people().count("p_1");

    expect(counts.toSorted((a, b) => a.place.localeCompare(b.place))).toEqual([
      { count: 3, id: INVITE, place: "accepted" },
      { count: 1, id: INVITE, place: "declined" },
      { count: 1, id: "root", place: "end" },
      { count: 6, id: VISIT.id, place: "step" },
      { count: 1, id: null, place: "stopped" },
    ]);
    await expect(people().count("p_2")).resolves.toEqual([]);
  });

  it("adds up what became of everybody, for each campaign of the organization alone", async () => {
    await seedAtStep(d1.client, "visited", { state: "done" });
    await seedAtStep(d1.client, "waiting", { type: "email" });
    await seedAtStep(d1.client, "invited", { state: "done", type: "connect" });
    await addStep("invited", EMAIL, { answer: "bounced", state: "done", type: "email" });
    await seedAtStep(d1.client, "accepted", { answer: "accepted", state: "done", type: "connect" });
    await addStep("accepted", EMAIL, { answer: "replied", state: "done", type: "email" });
    await place("accepted", { outcome: "stopped", stoppedStepId: EMAIL });
    await seedAtStep(d1.client, "known", { state: "known", type: "connect" });
    await addStep("known", EMAIL, { state: "done", type: "followup" });
    await place("known", { endLine: "root", outcome: "replied" });
    await seedAtStep(d1.client, "bounced", { answer: "bounced", state: "done", type: "email" });
    await seedAtStep(d1.client, "chatty", { state: "done" });
    await place("chatty", { endLine: "root", outcome: "replied" });
    await seedAtStep(d1.client, "commented", { state: "done", type: "comment" });

    await seedOrganization(d1.client, "o_2");
    await seedProduct(d1.client, "p_2", "o_2");
    await seedLead(d1.client, "theirs", { organizationId: "o_2", productId: "p_2" });
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_2", enteredAt: NOW, leadId: "theirs", stepId: VISIT.id },
    });

    await expect(people().listNumbers("o_1")).resolves.toEqual([
      { accepted: 1, campaignId: "p_1", contacted: 4, invited: 2, leads: 8, replied: 2 },
    ]);
    await expect(people().listNumbers("o_2")).resolves.toEqual([
      { accepted: 0, campaignId: "p_2", contacted: 0, invited: 0, leads: 1, replied: 0 },
    ]);
  });
});

describe("who is where", () => {
  it("lists a step by what happens next, who skipped it and who was stopped on it", async () => {
    await seedAtStep(d1.client, "later", { dueAt: minutesFromNow(9) });
    await seedAtStep(d1.client, "sooner", { dueAt: minutesFromNow(2) });
    await seedAtStep(d1.client, "unplanned");
    await d1.client.leadStep.deleteMany({ where: { leadId: "unplanned" } });
    await seedAtStep(d1.client, "asked", { answerBy: minutesFromNow(90), state: "done" });
    await seedAtStep(d1.client, "answered", {
      answer: "replied",
      answerBy: NOW,
      dueAt: minutesFromNow(3),
      state: "done",
    });
    await seedAtStep(d1.client, "skipped", { doneAt: minutesFromNow(1), state: "skipped" });
    await place("skipped", { stepId: EMAIL });
    await seedAtStep(d1.client, "stopped");
    await leads().takeOver({ leadId: "stopped", organizationId: "o_1" }, minutesFromNow(4));
    await seedAtStep(d1.client, "elsewhere", { stepId: EMAIL });

    await expect(listed({ step: VISIT.id })).resolves.toEqual([
      ["next", "sooner", 4],
      ["next", "answered", 4],
      ["next", "later", 4],
      ["next", "unplanned", 4],
      ["skipped", "skipped", 1],
      ["stopped", "stopped", 1],
      ["waiting", "asked", 1],
    ]);

    const rows = await people().listPage({
      campaignId: "p_1",
      group: "waiting",
      limit: 1,
      place: { step: VISIT.id },
      skip: 0,
    });
    expect(rows).toEqual([{ at: minutesFromNow(90), count: 1, group: "waiting", leadId: "asked" }]);
  });

  it("lists an end by outcome and everybody by when they came, whoever is last first", async () => {
    for (const [index, outcome] of (["replied", "quiet", "replied"] as const).entries()) {
      await seedAtStep(d1.client, `l_${String(index)}`);
      await d1.client.sequenceLead.update({
        data: {
          endedAt: minutesFromNow(index),
          endLine: "root",
          enteredAt: minutesFromNow(-index),
          outcome,
          stepId: null,
        },
        where: { leadId: `l_${String(index)}` },
      });
    }

    await expect(listed({ end: "root" })).resolves.toEqual([
      ["quiet", "l_1", 1],
      ["replied", "l_2", 2],
      ["replied", "l_0", 2],
    ]);
    await expect(listed({ end: EMAIL })).resolves.toEqual([]);
    await expect(listed("everybody")).resolves.toEqual([
      ["everybody", "l_0", 3],
      ["everybody", "l_1", 3],
      ["everybody", "l_2", 3],
    ]);
    await expect(listed("everybody", { limit: 2, skip: 2 })).resolves.toEqual([
      ["everybody", "l_2", 3],
    ]);
    await expect(listed({ end: "root" }, { group: "replied", limit: 1, skip: 1 })).resolves.toEqual(
      [["replied", "l_0", 2]],
    );
  });
});

/**
 * Invariant: every lead that came in is on exactly one step, at one end or stopped, and these add
 * up to all leads.
 */
describe("whatever happens to the leads of a sequence", () => {
  const LEADS = ["l_1", "l_2", "l_3", "l_4"];
  const PLACES = [VISIT.id, EMAIL, INVITE];
  const LINES = ["root", EMAIL];
  const everyone = { campaignId: "p_1", endLine: "root", endedAt: NOW };

  const event = fc.record({
    kind: fc.constantFrom(
      "enter",
      "goes_on",
      "goes_on",
      "ends",
      "ends_early",
      "replies",
      "replies_elsewhere",
      "is_decided",
      "gets_a_message",
      "is_taken_over",
      "is_stopped",
      "is_brought_back",
      "is_cleaned_up",
    ),
    leadId: fc.constantFrom(...LEADS),
    minute: fc.nat({ max: 3 }),
    place: fc.nat({ max: 2 }),
    status: fc.constantFrom("hidden", "rejected", "won", "replied", "meeting"),
  });

  type Event = typeof event extends fc.Arbitrary<infer T> ? T : never;

  async function happen({ kind, leadId, minute, place: index, status }: Event): Promise<void> {
    const at = minutesFromNow(minute);
    const stepId = PLACES[index] ?? VISIT.id;
    const endLine = LINES[index % LINES.length] ?? "root";
    const from = (await d1.client.sequenceLead.findUnique({ where: { leadId } }))?.stepId ?? null;
    const end = { endLine, leadId, outcome: "done", stepId: null } as const;

    switch (kind) {
      case "enter":
        await leads().enter(sequence, { endLine: null, outcome: null, stepId: VISIT.id }, at);
        break;
      case "goes_on":
        await leads().move(sequence, [{ endLine: null, from, leadId, outcome: null, stepId }], at);
        break;
      case "ends":
        await leads().move(sequence, [{ ...end, from }], at);
        break;
      case "ends_early":
        await leads().move(sequence, [{ ...end, from: null }], at);
        break;
      case "replies":
        await d1.client.leadStep.updateMany({ data: { answer: "replied" }, where: { leadId } });
        break;
      case "replies_elsewhere":
        await leads().endReplied(leadId, { endLine: "root", endedAt: at });
        break;
      case "is_decided":
        await d1.client.lead.update({ data: { status }, where: { id: leadId } });
        break;
      case "gets_a_message":
        await d1.client.leadMessage.deleteMany({ where: { leadId } });
        await seedMessageTo(d1.client, leadId, { occurredAt: at });
        break;
      case "is_taken_over":
        await leads().takeOver({ leadId, organizationId: "o_1" }, at);
        break;
      case "is_stopped":
        await leads().stopByPress(leadId, { canUndoUntil: minutesFromNow(3), stoppedAt: at });
        break;
      case "is_brought_back":
        await leads().undoPress(leadId, at);
        break;
      case "is_cleaned_up":
        await leads().stop({ ...everyone, behindReply: [] });
        break;
    }
  }

  it(
    "has each of them in one place, and every list as long as its count",
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.array(event, { maxLength: 25 }), async (events) => {
          await d1.client.lead.deleteMany();

          for (const leadId of LEADS) {
            await seedReady(d1.client, leadId);
          }

          await happen({ kind: "enter", leadId: "l_1", minute: 0, place: 0, status: "won" });

          for (const leadId of LEADS) {
            await addStep(leadId, VISIT.id, { type: "email" });
          }

          for (const one of events) {
            await happen(one);
          }

          const rows = await d1.client.sequenceLead.findMany();
          const counts = await people().count("p_1");
          const sumOf = (...kinds: string[]) =>
            counts
              .filter((one) => kinds.includes(one.place))
              .reduce((sum, { count }) => sum + count, 0);
          const everybody = (await listed("everybody")).length;

          for (const { endedAt, endLine, outcome, stepId, stoppedStepId } of rows) {
            const places = [stepId !== null, endLine !== null, stoppedStepId !== null];
            expect(places.filter(Boolean)).toHaveLength(1);
            expect(outcome === "stopped").toBe(stoppedStepId !== null);
            expect(endedAt === null).toBe(stepId !== null);
          }

          expect(rows).toHaveLength(LEADS.length);
          expect(everybody).toBe(LEADS.length);
          expect(sumOf("step", "end", "stopped")).toBe(LEADS.length);

          let stopped = 0;

          for (const step of PLACES) {
            const groups = await listed({ step });
            const here = groups.filter(([group]) => group === "next" || group === "waiting");
            const count = counts.find((one) => one.place === "step" && one.id === step)?.count;
            expect(here).toHaveLength(count ?? 0);
            stopped += groups.filter(([group]) => group === "stopped").length;
          }

          for (const end of LINES) {
            const count = counts.find((one) => one.place === "end" && one.id === end)?.count;
            expect(await listed({ end })).toHaveLength(count ?? 0);
          }

          expect(stopped).toBe(sumOf("stopped"));
        }),
        { numRuns: 60 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});
