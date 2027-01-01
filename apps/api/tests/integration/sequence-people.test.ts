import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadInSequenceResponseSchema } from "@huglead/shared/dtos";
import { ROOT_LINE, updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import { passDays, withDayToAnswer } from "../helpers/sequence-incoming.js";
import { eventsIn, expectEverybodyCountedOnce, PeopleViewer } from "../helpers/sequence-people.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  openTextWorld,
  ownText,
  replyByEmail,
  replyInChat,
  runSteps,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  acceptInvitation,
  actsOn,
  bringLead,
  closeSequenceWorld,
  placeOf,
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

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);

let world: TextWorld;
let viewer: PeopleViewer;

async function errorOf(response: Response): Promise<[number, string]> {
  return [response.status, ErrorResponseSchema.parse(await response.json()).message];
}

function idsOf(...leads: readonly LinkedinLead[]): string[] {
  return leads.map(({ lead }) => lead.id);
}

/** A moment of a day, as its minute. */
function minuteOf(at: string): string {
  return at.slice(0, 16);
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

describe("who is where in a sequence (integration)", () => {
  it("is counted once for everybody, and every list is as long as its count", async () => {
    const { id: connect, steps: asks } = addStep([], "connect");
    const { id: withdraw, steps } = addStep(addStep(asks, "email").steps, "withdraw", {
      line: connect,
    });
    const email = idAt(steps, 1);
    const [known, asked, accepts, unreachable, stopped] = [
      await bringTextLead(world),
      await bringLead(world),
      await bringTextLead(world, { distance: "SECOND_DEGREE" }),
      await bringLead(world, { distance: "FIRST_DEGREE" }),
      await bringLead(world),
    ];
    await runSteps(world, steps);
    await acceptInvitation(world, accepts);
    await world.clock.pass(time.TEN_MINUTES);
    expect((await viewer.press(stopped, true)).status).toBe(httpStatus.OK);

    await expect(viewer.counts()).resolves.toEqual({
      accepted: { [connect]: 1 },
      all: 5,
      declined: {},
      ends: { [ROOT_LINE]: 1 },
      steps: { [connect]: 1, [email]: 2 },
      stopped: 1,
    });
    await expect(viewer.ids(`step=${connect}`)).resolves.toEqual({
      stopped: idsOf(stopped),
      waiting: idsOf(asked),
    });
    await expect(viewer.ids(`step=${email}`)).resolves.toEqual({
      skipped: idsOf(unreachable),
      waiting: idsOf(known, accepts),
    });
    await expect(viewer.ids(`step=${withdraw}`)).resolves.toEqual({});
    await expect(viewer.ids(`end=${ROOT_LINE}`)).resolves.toEqual({
      skipped: idsOf(unreachable),
    });
    const [everybody] = await viewer.groups("all=true");
    expect(everybody).toMatchObject({ count: 5, group: "everybody" });
    await expectEverybodyCountedOnce(world);
  });

  it("says when somebody is next, and who they are", async () => {
    const steps = addStep([], "visit", { wait: waitOf(2) }).steps;
    const to = await bringLead(world);
    await startSequence(world, steps);
    const [next] = await viewer.groups(`step=${idAt(steps, 0)}`);

    expect(next).toEqual({
      count: 1,
      group: "next",
      people: [
        {
          at: new Date(Date.now() + 2 * time.ONE_DAY).toISOString(),
          company: null,
          companyLogoUrl: null,
          hasPerson: true,
          id: to.lead.id,
          name: "Odalys Renner",
          photoUrl: null,
          role: null,
        },
      ],
    });
  });

  it("comes in pages of 60 people for each group", async () => {
    const steps = stepsRightAway("visit");
    const to = await bringLead(world);
    await startSequence(world, steps);
    const { campaignId, organizationId, productId } = to.lead;
    const ids = Array.from({ length: 60 }, () => crypto.randomUUID());
    await prisma.lead.createMany({
      data: ids.map((id) => ({
        campaignId,
        editedName: "Somebody",
        id,
        messages: {},
        organizationId,
        personKey: id,
        productId,
        status: "ready" as const,
        topScore: 80,
      })),
    });
    await prisma.sequenceLead.createMany({
      data: ids.map((leadId, index) => ({
        campaignId,
        enteredAt: new Date(Date.now() + index),
        leadId,
        stepId: idAt(steps, 0),
      })),
    });

    const [first] = await viewer.groups("all=true");
    const [second] = await viewer.groups("all=true&group=everybody&page=2");

    expect(first?.count).toBe(61);
    expect(first?.people).toHaveLength(60);
    expect(second?.count).toBe(61);
    expect([...(first?.people ?? []), ...(second?.people ?? [])].map(({ id }) => id)).toEqual(
      expect.arrayContaining([...ids, to.lead.id]),
    );
    await expect(viewer.groups("all=true&group=everybody&page=3")).resolves.toEqual([]);

    const [next] = await viewer.groups(`step=${idAt(steps, 0)}`);
    expect(next?.count).toBe(61);
    expect(next?.people.slice(0, 2)).toMatchObject([{ id: to.lead.id }, { at: null }]);
  });

  it("leaves out who was deleted while the list was read", async () => {
    const steps = addStep([], "visit", { wait: waitOf(2) }).steps;
    await bringLead(world);
    await startSequence(world, steps);
    vi.spyOn(repositories.lead, "listByIds").mockResolvedValueOnce([]);

    await expect(viewer.groups(`step=${idAt(steps, 0)}`)).resolves.toEqual([
      { count: 1, group: "next", people: [] },
    ]);
  });

  it("adds up on Campaigns, too, with who was stopped", async () => {
    const { id: connect, steps } = addStep([], "connect");
    const [asked, accepts] = [await bringLead(world), await bringLead(world)];
    await runSteps(world, addStep(steps, "message").steps);
    await acceptInvitation(world, accepts);
    await viewer.press(asked, true);
    const response = await viewer.request("/sequences");

    await expect(response.json()).resolves.toMatchObject({
      data: {
        campaigns: [{ numbers: { accepted: 1, contacted: 2, invited: 2, leads: 2, replied: 0 } }],
      },
    });
    await expect(viewer.counts()).resolves.toMatchObject({ accepted: { [connect]: 1 }, all: 2 });
  });
}, 60_000);

describe("the history of a lead (integration)", () => {
  it("tells everything that happened, what was written, and what comes next", async () => {
    const wait = waitOf(3);
    const { id: email, steps: first } = addStep(stepsRightAway("visit", "connect"), "email");
    const steps = ownText(
      addStep(addStep(first, "like", { line: email }).steps, "visit", { line: email, wait }).steps,
      email,
      "Hello there",
      { subject: "Your invoices" },
    );
    const to = await bringTextLead(world, {
      distance: "SECOND_DEGREE",
      postUrl: "https://www.linkedin.com/posts/odalys_7210000000000000001",
    });
    await runSteps(world, steps);
    await acceptInvitation(world, to);
    await world.clock.pass(time.TEN_MINUTES);
    await expect(viewer.lead(to)).resolves.toMatchObject({
      turn: { isAsked: true, type: "email" },
    });
    await replyByEmail(world, to, {
      body_plain: "Tell me more\n\nOn Mon, 28 Dec 2026 at 12:10, Ada wrote:\n> Hello there",
    });
    await world.clock.pass(time.TEN_MINUTES);

    const history = await viewer.lead(to);

    expect(eventsIn(history)).toEqual([
      "done visit",
      "done connect",
      "accepted",
      "done email",
      "replied",
      "done like",
    ]);
    expect(history.events.filter((event) => "text" in event && event.text !== null)).toEqual([
      expect.objectContaining({ subject: "Your invoices", text: "Hello there", type: "email" }),
      expect.objectContaining({ kind: "replied", text: "Tell me more" }),
    ]);
    expect(history).toMatchObject({
      endLine: null,
      lead: { id: to.lead.id, name: "Odalys Renner" },
      outcome: null,
      signal: { source: "linkedin", url: expect.stringContaining("7210000000000000001") },
      stepId: history.way.at(-1),
      turn: { isAsked: false, type: "visit" },
    });
    expect(history.way).toHaveLength(5);
    expect(history.events.map(({ at }) => at)).toEqual(
      history.events.map(({ at }) => at).toSorted(),
    );
    const likedAt = history.events.at(-1)?.at ?? "";
    expect(minuteOf(history.turn?.at ?? "")).toBe(
      minuteOf(new Date(Date.parse(likedAt) + 3 * time.ONE_DAY).toISOString()),
    );
  });

  it.each([
    ["accepted", async (to: LinkedinLead) => acceptInvitation(world, to)],
    ["replied", async (to: LinkedinLead) => replyInChat(world, to)],
  ] as const)("has nothing to wait for once they %s while it is paused", async (kind, answer) => {
    const steps = stepsRightAway("connect", "message");
    const distance = kind === "accepted" ? "SECOND_DEGREE" : "FIRST_DEGREE";
    const to = await bringTextLead(world, { distance });
    await runSteps(world, steps);
    await expect(viewer.lead(to)).resolves.toMatchObject({ turn: { isAsked: true } });
    await switchSequence(world, "paused");
    await answer(to);

    const lead = await viewer.lead(to);
    expect(eventsIn(lead).at(-1)).toBe(kind);
    expect(lead.turn).toBeNull();
    const response = await viewer.request(`/leads/${to.lead.id}`);
    await expect(response.json()).resolves.toMatchObject({ data: { sequence: { turn: null } } });
  });

  it("tells who was connected before, what was skipped and that it is over", async () => {
    const steps = stepsRightAway("connect", "email");
    const to = await bringLead(world, { distance: "FIRST_DEGREE" });
    await runSteps(world, steps);
    const history = await viewer.lead(to);

    expect(eventsIn(history)).toEqual(["known", "skipped email", "finished"]);
    expect(history).toMatchObject({
      endLine: ROOT_LINE,
      events: [{}, { reason: "no_address" }, {}],
      outcome: "skipped",
      signal: null,
      stepId: null,
      turn: null,
    });
  });

  it("tells once that an invitation was accepted, also when nobody could withdraw it", async () => {
    const { id: line, steps } = addStep([], "connect");
    const to = await bringLead(world);
    const late = addStep(updateStep(steps, line, { within: 1 }), "withdraw", { line }).steps;
    await runSteps(world, addStep(late, "visit").steps);
    world.unipile.linkedin.relate(world.accountId, to.person, {
      distance: "FIRST_DEGREE",
      request: null,
    });
    vi.spyOn(repositories.leadStep, "listUnansweredInvitations").mockResolvedValue([]);
    await prisma.leadStep.updateMany({
      where: { leadId: to.lead.id, stepId: line },
      data: { answer: "expired", answeredAt: new Date() },
    });
    await world.clock.pass(time.ONE_HOUR);

    expect(eventsIn(await viewer.lead(to))).toEqual([
      "done connect",
      "accepted",
      "done visit",
      "finished",
    ]);
  });

  it("says that nobody accepted in time, and that an email came back", async () => {
    const { id: line, steps } = addStep([], "connect");
    const ask = updateStep(steps, line, { within: 1 });
    const to = await bringTextLead(world, { distance: "SECOND_DEGREE" });
    await runSteps(world, addStep(ask, "email", { line }).steps);
    await world.clock.pass(time.ONE_DAY + time.ONE_HOUR, time.ONE_HOUR);
    await expect(viewer.counts()).resolves.toMatchObject({ accepted: {}, declined: { [line]: 1 } });
    await prisma.leadStep.updateMany({
      where: { leadId: to.lead.id, type: "email" },
      data: { answer: "bounced", answeredAt: new Date() },
    });

    expect(eventsIn(await viewer.lead(to))).toEqual([
      "done connect",
      "declined",
      "done email",
      "bounced",
    ]);
  });

  it("tells what came back in the chat, and nothing of a message nobody answered", async () => {
    const [answers, silent] = [await bringTextLead(world), await bringTextLead(world)];
    await runSteps(world, withDayToAnswer("connect", "message"));
    await replyInChat(world, answers, "Tell me more");
    await passDays(world, 1);

    const answered = await viewer.lead(answers);
    expect(eventsIn(answered)).toEqual(["known", "done message", "replied", "finished"]);
    expect(answered.events[2]).toMatchObject({ text: "Tell me more" });
    expect(eventsIn(await viewer.lead(silent))).toEqual(["known", "done message", "finished"]);
  });

  it("has no reply that a colleague got, or that came after the end", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, stepsRightAway("email"));
    await replyByEmail(world, to, { body_plain: "To the sequence" });
    const { id: endedLead, organizationId } = to.lead;
    const { member } = world.organization;
    const theirs = await prisma.sendingAccount.create({
      data: {
        attemptedAt: new Date(),
        connectedAt: new Date(),
        kind: "email",
        organizationId,
        state: crypto.randomUUID(),
        unipileAccountId: crypto.randomUUID(),
        userId: member.id,
      },
    });
    const { sendingAccountId: ours } = await prisma.leadMessage.findFirstOrThrow({
      where: { direction: "incoming", leadId: endedLead },
    });
    const write = async (text: string, sendingAccountId: string | null, occurredAt: Date) =>
      prisma.leadMessage.create({
        data: {
          channel: "email",
          direction: "incoming",
          kind: "answer",
          leadId: endedLead,
          occurredAt,
          organizationId,
          pressId: crypto.randomUUID(),
          sendTo: to.email,
          sendingAccountId,
          state: "sent",
          text,
        },
      });
    await write("To a colleague", theirs.id, new Date(Date.now() - time.ONE_MINUTE));
    await write("After the end", ours, new Date(Date.now() + time.ONE_MINUTE));
    await write("To an account that is gone", null, new Date(Date.now() - time.ONE_MINUTE));
    const texts = (await viewer.lead(to)).events.flatMap((event) =>
      event.kind === "replied" ? [event.text] : [],
    );

    expect(texts.toSorted()).toEqual(["To an account that is gone", "To the sequence"]);
  });
}, 90_000);

describe("who sees the people of a sequence (integration)", () => {
  it("is nobody outside of the organization, and nobody without the flag", async () => {
    const steps = stepsRightAway("visit");
    const to = await bringLead(world);
    await startSequence(world, steps);
    const other = await openTextWorld();
    const stranger = new PeopleViewer(web, other);
    const intruder = new PeopleViewer(web, world, other.organization.owner);
    const notFound = [httpStatus.NOT_FOUND, errors.NOT_FOUND];
    const requests = (one: PeopleViewer) => [
      async () => one.requestLead(to.lead.id),
      async () => one.press(to, true),
      async () => one.press(to, false),
    ];
    await startSequence(other, stepsRightAway("visit"));

    for (const request of [
      ...requests(stranger),
      ...requests(intruder),
      async () => intruder.requestPeople("all=true"),
      async () => viewer.requestLead(crypto.randomUUID()),
    ]) {
      await expect(errorOf(await request())).resolves.toEqual(notFound);
    }

    env.FEATURE_FLAGS_ON = ["send-from-huglead"];

    for (const request of [...requests(viewer), async () => viewer.requestPeople("all=true")]) {
      await expect(errorOf(await request())).resolves.toEqual(notFound);
    }

    await expect(placeOf(to)).resolves.toMatchObject({ stepId: idAt(steps, 0) });
  });

  it("asks for one place at a time, and for the lead's own campaign", async () => {
    const to = await bringLead(world);
    await startSequence(world, stepsRightAway("visit"));
    expect((await viewer.requestPeople("")).status).toBe(httpStatus.BAD_REQUEST);
    expect((await viewer.requestPeople("all=true&end=root")).status).toBe(httpStatus.BAD_REQUEST);

    const elsewhere = `/campaigns/${crypto.randomUUID()}/sequence`;
    expect((await viewer.request(`${elsewhere}/leads/${to.lead.id}`)).status).toBe(
      httpStatus.NOT_FOUND,
    );
    expect((await viewer.request(`${elsewhere}/people?all=true`)).status).toBe(
      httpStatus.NOT_FOUND,
    );
  });
}, 60_000);

describe("stopping it for one lead (integration)", () => {
  const stepsWith = {
    connect: stepsRightAway("connect"),
    email: stepsRightAway("email"),
    message: stepsRightAway("connect", "message"),
    visit: stepsRightAway("visit"),
  };

  it("ends it at once, and brings them back to the same step and time within a minute", async () => {
    const steps = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(1, "hours") }).steps;
    const to = await bringLead(world);
    await runSteps(world, steps, time.TEN_MINUTES);
    const before = await viewer.lead(to);
    expect(before.turn).toMatchObject({ type: "follow" });

    const pressed = LeadInSequenceResponseSchema.parse(
      await (await viewer.press(to, true)).json(),
    ).data;
    expect(pressed).toMatchObject({ outcome: "stopped", stepId: before.stepId, turn: null });
    expect(eventsIn(pressed)).toEqual(["done visit", "stopped"]);
    expect((await viewer.press(to, true)).status).toBe(httpStatus.OK);

    vi.setSystemTime(Date.now() + time.ONE_MINUTE - 1);
    const undone = await viewer.press(to, false);
    await expect(undone.json()).resolves.toEqual({ data: before, success: true });
    expect((await viewer.press(to, false)).status).toBe(httpStatus.OK);
    await world.clock.pass(time.ONE_HOUR);
    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
  });

  it("can't be taken back after a minute, or for who is through", async () => {
    const [to, through] = [await bringLead(world), await bringLead(world)];
    await startSequence(world, stepsRightAway("visit"));
    await viewer.press(to, true);
    await world.clock.deliverDue();
    await world.clock.pass(time.TEN_MINUTES);

    for (const lead of [to, through]) {
      await expect(errorOf(await viewer.press(lead, false))).resolves.toEqual([
        httpStatus.CONFLICT,
        errors.CONFLICT,
      ]);
    }

    expect((await viewer.press(through, true)).status).toBe(httpStatus.OK);
    await expect(placeOf(through)).resolves.toMatchObject({ outcome: "done" });
    expect(actsOn(world, to.person)).toEqual([]);
  });

  it.each(["visit", "connect", "message", "email"] as const)(
    "wins against the claim of a step that comes right after, for %s",
    async (type) => {
      const distance = type === "connect" ? "SECOND_DEGREE" : "FIRST_DEGREE";
      const to = await bringTextLead(world, { distance });
      const { leadStep } = repositories;
      const claim = leadStep.claim.bind(leadStep);
      const spy = vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        await viewer.press(to, true);
        return claim(step);
      });
      await runSteps(world, stepsWith[type]);

      expect(spy).toHaveBeenCalled();
      expect(actsOn(world, to.person)).toEqual([]);
      expect(world.unipile.linkedin.messages).toEqual([]);
      expect(world.unipile.mailboxes.sentTo(to.email)).toEqual([]);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped" });
    },
  );

  it.each(["connect", "message", "email"] as const)(
    "wins as long as the %s isn't on its way, and an undo sends it after all",
    async (type) => {
      const distance = type === "connect" ? "SECOND_DEGREE" : "FIRST_DEGREE";
      const to = await bringTextLead(world, { distance });
      const { leadStep } = repositories;
      const claim = leadStep.claim.bind(leadStep);
      const sent = () =>
        actsOn(world, to.person).length +
        world.unipile.linkedin.messages.length +
        world.unipile.mailboxes.sentTo(to.email).length;
      vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
        const isClaimed = await claim(step);
        await viewer.press(to, true);
        return isClaimed;
      });
      await startSequence(world, stepsWith[type]);
      await world.clock.deliverDue();

      while (vi.mocked(leadStep.claim).mock.calls.length === 0) {
        await world.clock.pass(time.ONE_MINUTE);
      }

      expect(sent()).toBe(0);
      expect((await viewer.press(to, false)).status).toBe(httpStatus.OK);
      await world.clock.pass(time.THIRTY_MINUTES);
      expect(sent()).toBe(1);
      expect(eventsIn(await viewer.lead(to)).at(-1)).toBe(`done ${type}`);
    },
  );

  it("holds while the sequence is paused, and the history shows what had gone out", async () => {
    const to = await bringLead(world);
    await runSteps(world, stepsRightAway("visit", "connect"));
    await switchSequence(world, "paused");
    await viewer.press(to, true);
    await switchSequence(world, "running");
    await world.clock.pass(time.ONE_MINUTE);
    await acceptInvitation(world, to);
    await world.clock.pass(time.ONE_HOUR);

    const history = await viewer.lead(to);
    expect(history.outcome).toBe("stopped");
    expect(eventsIn(history)).toEqual(["done visit", "done connect", "stopped", "accepted"]);
  });
}, 90_000);
