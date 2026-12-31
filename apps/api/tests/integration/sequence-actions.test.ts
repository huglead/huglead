import { type LeadStep, prisma, repositories } from "@huglead/db";
import { httpStatus, limits, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { ROOT_LINE, updateStep } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readConnectionWhenDue } from "../../src/engine/sending/connections.js";
import { profileLimitOf } from "../../src/engine/sending/daily-limit.js";
import { runSequences } from "../../src/engine/sequences/run-sequences.js";
import { claimPlaces } from "../../src/lib/claim-places.js";
import { leadMessageService, sequenceService } from "../../src/services/index.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import type { UnipileFailure } from "../helpers/fake-unipile-part.js";
import {
  type LinkedinLead,
  profileReads,
  seedLinkedinLead,
  seenProfile,
} from "../helpers/lead-linkedin.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  acceptInvitation,
  actsOf,
  actsOn,
  bringLead,
  closeSequenceWorld,
  mostInADay,
  NOON,
  openSequenceWorld,
  placeOf,
  type SequenceWorld,
  startSequence,
  startWithWords,
  stepOf,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const DOWN: UnipileFailure = {
  status: httpStatus.SERVICE_UNAVAILABLE,
  type: "provider/service_unavailable",
};
const LIMIT: UnipileFailure = {
  status: httpStatus.TOO_MANY_REQUESTS,
  type: "provider/usage_limit_reached",
};
const OWN_POST = "https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000001";

let world: SequenceWorld;

/** Connect with a day to answer: a visit behind Accepted, a withdrawal behind Not accepted. */
function invitingSteps(): { inviteId: string; steps: SequenceStep[] } {
  const { id: inviteId, steps } = addStep([], "connect");
  const behindYes = addStep(updateStep(steps, inviteId, { within: 1 }), "visit");

  return { inviteId, steps: addStep(behindYes.steps, "withdraw", { line: inviteId }).steps };
}

async function lookedAt(
  to: Pick<LinkedinLead, "lead">,
  stepId: string,
): Promise<Pick<LeadStep, "answer" | "dueAt" | "skippedFor" | "state" | "tries">> {
  const { answer, dueAt, skippedFor, state, tries } = await stepOf(to, stepId);
  return { answer, dueAt, skippedFor, state, tries };
}

async function run(steps: readonly SequenceStep[], ms: number = time.TEN_MINUTES): Promise<void> {
  await startSequence(world, steps);
  await world.clock.deliverDue();
  await world.clock.pass(ms);
}

function inTime(ms: number): Date {
  return new Date(NOON.getTime() + ms);
}

async function accountInHuglead() {
  const { organizationId, userId } = world.campaign;
  const account = await repositories.sendingAccount.findConnected({
    kind: "linkedin",
    organizationId,
    userId,
  });

  if (account === null) {
    throw new Error("LinkedIn isn't connected");
  }

  return account;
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

describe("who comes into a sequence (integration)", () => {
  it("every ready lead nobody wrote to, and later ones by themselves", async () => {
    const { campaign, clock } = world;
    const [ready, contacted, rejected, invited] = [
      await bringLead(world),
      await bringLead(world, { status: "contacted" }),
      await bringLead(world, { status: "rejected" }),
      await bringLead(world),
    ];
    await leadMessageService.requestConnection(
      {
        leadId: invited.lead.id,
        organizationId: campaign.organizationId,
        userId: campaign.userId,
      },
      seenProfile(invited),
    );

    await run(stepsRightAway("visit"));
    const later = await bringLead(world);
    await clock.pass(time.TEN_MINUTES);

    expect(actsOf(world.unipile, "visit").map(({ personId }) => personId)).toEqual([
      ready.person.id,
      later.person.id,
    ]);
    const places = await prisma.sequenceLead.findMany({
      where: { campaignId: campaign.campaignId },
      select: { leadId: true, outcome: true },
    });
    expect(places.toSorted((one, other) => one.leadId.localeCompare(other.leadId))).toEqual(
      [ready, later]
        .map(({ lead }) => ({ leadId: lead.id, outcome: "done" }))
        .toSorted((one, other) => one.leadId.localeCompare(other.leadId)),
    );
    expect([contacted, rejected].map(({ person }) => actsOn(world, person))).toEqual([[], []]);
  });
}, 60_000);

describe("the way a lead goes (integration)", () => {
  it("waits as long as each step says, and as long as an invitation has to be answered", async () => {
    const { id: inviteId, steps } = addStep(
      addStep(stepsRightAway("visit"), "follow", { wait: waitOf(2, "hours") }).steps,
      "connect",
      { wait: waitOf(1) },
    );
    const patient = updateStep(steps, inviteId, { within: 2 });
    const to = await bringLead(world);

    await run(addStep(patient, "withdraw", { line: inviteId, wait: waitOf(9) }).steps);
    await world.clock.pass(3 * time.ONE_DAY + 6 * time.ONE_HOUR, time.ONE_HOUR);

    const [visited = 0, followed = 0, invited = 0, withdrawn = 0] = (
      ["visit", "follow", "connect", "withdraw"] as const
    ).map((action) => actsOf(world.unipile, action)[0]?.at);
    expect(actsOn(world, to.person)).toEqual(["visit", "follow", "connect", "withdraw"]);
    expect(visited).toBe(NOON.getTime());

    for (const [passed, wanted] of [
      [followed - visited, 2 * time.ONE_HOUR],
      [invited - followed, time.ONE_DAY],
      [withdrawn - invited, 2 * time.ONE_DAY],
    ] as const) {
      expect(passed).toBeGreaterThanOrEqual(wanted);
      expect(passed).toBeLessThan(wanted + 2 * time.ONE_HOUR);
    }
  });

  it.each(["LinkedIn tells", "somebody opens the lead"])(
    "is Accepted once %s, and Not accepted for whoever doesn't answer",
    async (how) => {
      const { inviteId, steps } = invitingSteps();
      const [yes, no] = [await bringLead(world), await bringLead(world)];
      await run(steps);

      if (how === "LinkedIn tells") {
        await acceptInvitation(world, yes);
      } else {
        const { accountId, unipile } = world;
        unipile.linkedin.relate(accountId, yes.person, { distance: "FIRST_DEGREE", request: null });
        vi.setSystemTime(Date.now() + 6 * time.ONE_HOUR);
        await readConnectionWhenDue(await accountInHuglead(), {
          address: yes.address,
          leadId: yes.lead.id,
          organizationId: yes.lead.organizationId,
        });
      }

      await world.clock.pass(time.THIRTY_MINUTES);
      expect(actsOn(world, yes.person)).toEqual(["connect", "visit"]);
      expect(actsOn(world, no.person)).toEqual(["connect"]);

      await world.clock.pass(time.ONE_DAY + time.ONE_HOUR, time.THIRTY_MINUTES);
      expect(actsOn(world, no.person)).toEqual(["connect", "withdraw"]);
      await expect(placeOf(yes)).resolves.toEqual({
        endLine: ROOT_LINE,
        outcome: "done",
        stepId: null,
      });
      await expect(placeOf(no)).resolves.toEqual({
        endLine: inviteId,
        outcome: "declined",
        stepId: null,
      });
    },
  );

  it("goes on down Replied with somebody who replied", async () => {
    const to = await bringLead(world);
    const { id: line, steps } = addStep([], "message");
    const { id: visitId, steps: answered } = addStep(steps, "visit", { line });
    await startWithWords(world, answered);
    await runSequences();
    const { id } = await stepOf(to, line);
    await prisma.leadStep.update({
      where: { id },
      data: { answer: "replied", answeredAt: NOON, doneAt: NOON, state: "done" },
    });
    await runSequences();
    await prisma.lead.update({ where: { id: to.lead.id }, data: { status: "replied" } });
    await world.clock.pass(time.TEN_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(lookedAt(to, visitId)).resolves.toMatchObject({ state: "done" });
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: line, outcome: "done" });
  });

  it("doesn't move at an acceptance while it is stopped, and does afterwards", async () => {
    const to = await bringLead(world);
    await run(invitingSteps().steps);

    await switchSequence(world, "paused");
    await acceptInvitation(world, to);
    await world.clock.pass(time.TEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["connect"]);

    await switchSequence(world, "running");
    await world.clock.pass(time.TEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["connect", "visit"]);
  });
}, 60_000);

describe("an invitation nobody answered in time (integration)", () => {
  async function inviteAndWait(): Promise<{ inviteId: string; to: LinkedinLead }> {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world);
    await run(steps);
    vi.setSystemTime(inTime(time.ONE_DAY + time.ONE_HOUR));

    return { inviteId, to };
  }

  it("is looked at once more, since LinkedIn may not have told", async () => {
    const { inviteId, to } = await inviteAndWait();
    const { accountId, clock, unipile } = world;
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    await clock.runCron();

    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: "accepted" });
    await clock.pass(time.TEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["connect", "visit"]);
  });

  it("waits a day when LinkedIn can't be asked", async () => {
    const { inviteId, to } = await inviteAndWait();
    const { accountId, clock, unipile } = world;
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    unipile.failNextWith(DOWN);
    await clock.runCron();
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: null });

    await clock.pass(time.ONE_DAY, 6 * time.ONE_HOUR);
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: "accepted" });
  });

  it("is over three days later when LinkedIn could never be asked, with a try a day", async () => {
    const { inviteId, to } = await inviteAndWait();
    const { clock, unipile } = world;
    const reads = profileReads(unipile).length;

    for (let day = 0; day < 3; day += 1) {
      unipile.failNextWith(DOWN);
      await clock.runCron();
      await clock.pass(time.ONE_DAY - time.ONE_HOUR, 6 * time.ONE_HOUR);
      await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: null });
      expect(profileReads(unipile)).toHaveLength(reads + day + 1);
      vi.setSystemTime(Date.now() + time.ONE_HOUR);
    }

    unipile.failNextWith(DOWN);
    await clock.runCron();
    await clock.pass(time.TEN_MINUTES);
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: "expired" });
    expect(actsOn(world, to.person)).toEqual(["connect", "withdraw"]);
  });

  it("gets all its tries, however often the invitation was put back", async () => {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world);
    world.unipile.linkedin.refuseNext(LIMIT);
    await run(steps);
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ state: "waiting", tries: 1 });

    await world.clock.pass(time.ONE_DAY + time.TEN_MINUTES, time.THIRTY_MINUTES);
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ state: "done", tries: 0 });
  });

  it("waits a day when no profile may be read any more", async () => {
    const { inviteId, to } = await inviteAndWait();
    const account = await accountInHuglead();

    for (let read = 0; read < limits.MAX_LINKEDIN_PROFILES_PER_DAY; read += 1) {
      await claimPlaces([profileLimitOf(account)], { id: `read-${String(read)}` });
    }

    const reads = profileReads(world.unipile).length;
    await world.clock.runCron();
    expect(profileReads(world.unipile)).toHaveLength(reads);
    await expect(stepOf(to, inviteId)).resolves.toMatchObject({
      answer: null,
      answerBy: new Date(Date.now() + time.ONE_DAY),
    });
  });

  it("is over when Huglead doesn't know the profile any more", async () => {
    const { inviteId, to } = await inviteAndWait();
    await prisma.leadConnection.deleteMany({ where: { leadId: to.lead.id } });
    await world.clock.runCron();

    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: "expired" });
  });

  it("keeps the lead where they are when they accept later", async () => {
    const { inviteId, to } = await inviteAndWait();
    await world.clock.runCron();
    await world.clock.pass(time.TEN_MINUTES);
    const place = await placeOf(to);

    await acceptInvitation(world, to);
    await world.clock.pass(time.TEN_MINUTES);

    await expect(placeOf(to)).resolves.toEqual(place);
    expect(actsOn(world, to.person)).toEqual(["connect", "withdraw"]);
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: "expired" });
  });
}, 60_000);

describe("a step that can't be done for a lead (integration)", () => {
  async function expectSkipped(
    to: LinkedinLead,
    steps: readonly SequenceStep[],
    skippedFor: LeadStep["skippedFor"],
  ): Promise<void> {
    const last = addStep(steps, "visit");
    await run(last.steps, time.THIRTY_MINUTES);
    await expect(lookedAt(to, idAt(steps, 0))).resolves.toMatchObject({
      skippedFor,
      state: "skipped",
    });
    await expect(lookedAt(to, last.id)).resolves.not.toMatchObject({ state: "waiting" });
  }

  it.each(["visit", "follow", "like", "connect"] as const)(
    "%s, without a LinkedIn profile, is skipped at once",
    async (type) => {
      const to = await bringLead(world);
      await prisma.lead.update({
        where: { id: to.lead.id },
        data: { personKey: "https://reddit.com/user/odalys" },
      });
      const steps = stepsRightAway(type);
      await startSequence(world, steps);

      await expect(lookedAt(to, idAt(steps, 0))).resolves.toMatchObject({
        skippedFor: "no_profile",
        state: "skipped",
      });
      expect(world.unipile.requests).toEqual([]);
    },
  );

  it("is skipped as well when the profile goes just before", async () => {
    const to = await bringLead(world);
    const steps = stepsRightAway("visit");
    await startSequence(world, steps);
    await prisma.lead.update({
      where: { id: to.lead.id },
      data: { personKey: "https://reddit.com/user/odalys" },
    });
    await world.clock.deliverDue();

    await expect(lookedAt(to, idAt(steps, 0))).resolves.toMatchObject({ skippedFor: "no_profile" });
  });

  it.each(["visit", "follow", "like"] as const)(
    "%s goes past somebody who left LinkedIn",
    async (type) => {
      const to = await bringLead(world);
      world.unipile.linkedin.leave(to.person);

      await expectSkipped(to, stepsRightAway(type), "no_profile");
      expect(actsOn(world, to.person)).toEqual([]);
    },
  );

  it("visit goes past somebody whom LinkedIn lets nobody visit", async () => {
    const to = await bringLead(world, { takesVisits: false });
    await expectSkipped(to, stepsRightAway("visit"), "no_profile");
    expect(actsOn(world, to.person)).toEqual([]);
  });

  it("goes on after LinkedIn refuses it for this lead", async () => {
    const to = await bringLead(world);
    world.unipile.linkedin.refuseNext({
      status: httpStatus.UNPROCESSABLE_CONTENT,
      type: "provider/unprocessable_entity",
    });
    await expectSkipped(to, stepsRightAway("follow"), "refused");
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it.each([
    { what: "somebody who left", change: {}, isGone: true },
    { what: "somebody out of reach", change: { distance: "OUT_OF_NETWORK" }, isGone: false },
    { what: "somebody who asked first", change: { request: "received" }, isGone: false },
  ] as const)("connect takes $what as not accepted", async ({ change, isGone }) => {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world, change);

    if (isGone) {
      world.unipile.linkedin.leave(to.person);
    }

    await run(steps, time.THIRTY_MINUTES);

    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({
      skippedFor: "not_invitable",
      state: "skipped",
    });
    expect(actsOn(world, to.person)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: inviteId });
  });
}, 60_000);

describe("connect (integration)", () => {
  it("sends nothing to somebody who is connected, who goes down Accepted", async () => {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world, { distance: "FIRST_DEGREE" });
    await run(steps);

    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ state: "known" });
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("knows that somebody is connected without asking LinkedIn again", async () => {
    const to = await bringLead(world, { distance: "FIRST_DEGREE" });
    const steps = addStep(stepsRightAway("visit"), "connect");
    await run(steps.steps);

    expect(profileReads(world.unipile)).toHaveLength(1);
    await expect(lookedAt(to, steps.id)).resolves.toMatchObject({ state: "known" });
  });

  it("counts an invitation the member sent on LinkedIn, and waits from now on", async () => {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world, { request: "sent" });
    await run(steps);

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(stepOf(to, inviteId)).resolves.toMatchObject({
      answerBy: inTime(time.ONE_DAY),
      state: "done",
    });
  });
}, 60_000);

describe("like (integration)", () => {
  function likedPosts(): string[] {
    return world.unipile.posts.likes.map(({ postId }) => postId);
  }

  it("takes the post that made them a lead, however old it is", async () => {
    const to = await bringLead(world, { postUrl: OWN_POST });
    const { posts } = world.unipile;
    const own = posts.publish("activity:7300000000000000001", {
      authorId: to.person.id,
      createdAt: "2025-01-01T12:00:00.000Z",
    });
    const steps = stepsRightAway("like");
    await run(steps);

    expect(likedPosts()).toEqual([own.id]);
    await expect(stepOf(to, idAt(steps, 0))).resolves.toMatchObject({ postId: own.id });
  });

  it.each([
    { what: "is gone", publish: false, change: {} },
    { what: "is somebody else's", publish: true, change: { authorId: "ACoAAsomebody" } },
    { what: "takes no likes", publish: true, change: { takesReactions: false } },
  ])("takes their newest post when that one $what", async ({ change, publish }) => {
    const { posts } = world.unipile;
    const { person } = await bringLead(world, { postUrl: OWN_POST });

    if (publish) {
      posts.publish("activity:7300000000000000001", { authorId: person.id, ...change });
    }

    const newest = posts.publish("activity:2", {
      authorId: person.id,
      createdAt: "2026-12-28T08:00:00.000Z",
    });
    posts.publish("activity:3", { authorId: person.id, createdAt: "2026-12-28T06:00:00.000Z" });
    posts.publish("activity:4", {
      authorId: person.id,
      createdAt: "2026-12-28T09:00:00.000Z",
      isRepost: true,
    });
    posts.publish("activity:5", { authorId: person.id, createdAt: null });
    await run(stepsRightAway("like"));

    expect(likedPosts()).toEqual([newest.id]);
  });

  it("goes past somebody whose posts are more than 90 days old or liked already", async () => {
    const { accountId, organization, unipile } = world;
    const to = await seedLinkedinLead(unipile, organization);
    const authorId = to.person.id;
    unipile.posts.publish("activity:2", {
      authorId,
      createdAt: inTime(-91 * time.ONE_DAY).toISOString(),
    });
    const liked = unipile.posts.publish("activity:3", { authorId });
    unipile.posts.likes.push({ accountId, at: Date.now(), postId: liked.id });
    const steps = stepsRightAway("like");
    await run(steps);

    await expect(lookedAt(to, idAt(steps, 0))).resolves.toMatchObject({ skippedFor: "no_post" });
    expect(unipile.posts.likes).toHaveLength(1);
  });

  it("waits an hour when the post can't be read", async () => {
    const to = await bringLead(world, { postUrl: OWN_POST });
    const steps = addStep(stepsRightAway("visit"), "like");
    await startSequence(world, steps.steps);
    await world.clock.deliverDue();
    await world.clock.runCron();
    world.unipile.failNextWith(DOWN);
    vi.setSystemTime(Date.now() + time.FIVE_MINUTES);
    await world.clock.deliverDue();

    await expect(lookedAt(to, steps.id)).resolves.toMatchObject({ state: "waiting", tries: 1 });
  });
}, 60_000);

describe("withdraw (integration)", () => {
  it("does nothing when there is no invitation any more", async () => {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world);
    await run(steps);
    const { accountId, clock, unipile } = world;
    unipile.linkedin.relate(accountId, to.person, { request: null });
    await clock.pass(time.ONE_DAY + time.ONE_HOUR, time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["connect"]);
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: inviteId, outcome: "declined" });
  });

  it("sends somebody who accepted at the last moment down Accepted", async () => {
    const { inviteId, steps } = invitingSteps();
    const to = await bringLead(world);
    await run(steps);
    const { accountId, clock, unipile } = world;
    vi.setSystemTime(inTime(time.ONE_DAY + time.ONE_HOUR));
    await runSequences();
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    await clock.deliverDue();
    await clock.pass(time.TEN_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["connect", "visit"]);
    await expect(lookedAt(to, inviteId)).resolves.toMatchObject({ answer: "accepted" });
    await expect(placeOf(to)).resolves.toMatchObject({ endLine: ROOT_LINE, outcome: "done" });
  });
}, 60_000);

describe("a step that doesn't work right now (integration)", () => {
  it.each([
    { failure: LIMIT, type: "follow", waitMs: time.ONE_DAY, what: "LinkedIn's own limit" },
    { failure: LIMIT, type: "connect", waitMs: time.ONE_DAY, what: "LinkedIn's own limit" },
    {
      failure: { status: httpStatus.FORBIDDEN, type: "api/inactive_subscription" },
      type: "visit",
      waitMs: time.ONE_HOUR,
      what: "an ended subscription",
    },
  ] as const)("$type waits after $what", async ({ failure, type, waitMs }) => {
    const to = await bringLead(world);
    const steps = stepsRightAway(type);
    world.unipile.linkedin.refuseNext(failure);
    await startSequence(world, steps);
    await world.clock.deliverDue();

    await expect(lookedAt(to, idAt(steps, 0))).resolves.toEqual({
      answer: null,
      dueAt: inTime(waitMs),
      skippedFor: null,
      state: "waiting",
      tries: 1,
    });

    await world.clock.pass(waitMs + time.TEN_MINUTES, time.THIRTY_MINUTES);
    expect(actsOn(world, to.person)).toEqual([type]);
  });

  it("holds everything once LinkedIn signs the sender out, and says so", async () => {
    const [first, second] = [await bringLead(world), await bringLead(world)];
    world.unipile.linkedin.refuseNext({
      status: httpStatus.UNAUTHORIZED,
      type: "provider/invalid_authorization",
    });
    await run(stepsRightAway("follow"), 2 * time.ONE_HOUR);

    expect([first, second].map(({ person }) => actsOn(world, person))).toEqual([[], []]);
    const { campaignId, organizationId } = world.campaign;
    await expect(sequenceService.read(organizationId, campaignId)).resolves.toMatchObject({
      signedOut: ["linkedin"],
      status: "running",
    });
  });

  it("is given up after five tries, and the lead goes on", async () => {
    const to = await bringLead(world);
    const steps = stepsRightAway("follow", "visit");

    for (let refusal = 0; refusal < 6; refusal += 1) {
      world.unipile.linkedin.refuseNext({
        status: httpStatus.FORBIDDEN,
        type: "api/inactive_subscription",
      });
    }

    await run(steps, 7 * time.ONE_HOUR);

    await expect(lookedAt(to, idAt(steps, 0))).resolves.toMatchObject({
      skippedFor: "unavailable",
      state: "skipped",
      tries: 5,
    });
    expect(actsOn(world, to.person)).toEqual(["visit"]);
  });

  it("tries again in an hour when a profile can't be read", async () => {
    const to = await bringLead(world);
    const steps = stepsRightAway("visit");
    world.unipile.failNextWith(DOWN);
    await startSequence(world, steps);
    await world.clock.deliverDue();

    await expect(lookedAt(to, idAt(steps, 0))).resolves.toMatchObject({
      dueAt: inTime(time.ONE_HOUR),
      state: "waiting",
      tries: 1,
    });
  });
}, 60_000);

describe("how fast an account goes (integration)", () => {
  it("does what is due although time passes while it looks for a place", async () => {
    serveDurableObjects({ onCall: () => vi.setSystemTime(Date.now() + 1) });
    const to = await bringLead(world);
    await run(stepsRightAway("visit", "follow"));

    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
  });

  it("does one thing at a time, however many jobs come together", async () => {
    await bringLead(world);
    await bringLead(world);
    const steps = stepsRightAway("follow");
    await startSequence(world, steps);
    const { campaign, clock, unipile } = world;
    const where = { campaignId: campaign.campaignId };
    const data = { dueAt: new Date(), handedOutAt: new Date() };
    await prisma.leadStep.updateMany({ where, data });
    const waiting = await prisma.leadStep.findMany({ where, select: { id: true } });
    sentJobs.length = 0;

    await Promise.all(
      waiting.map(async ({ id: leadStepId }) =>
        clock.deliver({ leadStepId, type: "sequence.step" }),
      ),
    );
    expect(unipile.linkedin.follows).toHaveLength(1);

    await clock.pass(time.ONE_MINUTE);
    expect(unipile.linkedin.follows).toHaveLength(2);
    const [first, second] = unipile.linkedin.follows;
    expect((second?.at ?? 0) - (first?.at ?? 0)).toBe(time.ONE_MINUTE);
    await expect(
      prisma.leadStep.findMany({ where, select: { state: true, tries: true } }),
    ).resolves.toEqual([
      { state: "done", tries: 0 },
      { state: "done", tries: 0 },
    ]);
  });

  it("reads no more profiles in a day than anybody may, and visits the rest later", async () => {
    const most = limits.MAX_LINKEDIN_PROFILES_PER_DAY;
    const account = await accountInHuglead();

    for (let read = 1; read < most; read += 1) {
      await claimPlaces([profileLimitOf(account)], { id: `read-${String(read)}` });
    }

    const [first, second] = [await bringLead(world), await bringLead(world)];
    const steps = stepsRightAway("visit");
    await run(steps, time.ONE_HOUR);

    const visited = () => actsOf(world.unipile, "visit");
    expect(visited()).toHaveLength(1);
    const waiting = actsOn(world, first.person).length === 0 ? first : second;
    await expect(lookedAt(waiting, idAt(steps, 0))).resolves.toMatchObject({
      state: "waiting",
      tries: 0,
    });

    await world.clock.pass(time.ONE_DAY, time.THIRTY_MINUTES);
    expect(visited()).toHaveLength(2);
    expect(mostInADay(visited())).toBe(1);
  });

  it("hands a step out again when its job got lost", async () => {
    const to = await bringLead(world);
    await startSequence(world, stepsRightAway("follow"));
    sentJobs.length = 0;

    await world.clock.pass(time.FIFTEEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual([]);
    await world.clock.pass(time.FIFTEEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["follow"]);
  });
}, 60_000);
