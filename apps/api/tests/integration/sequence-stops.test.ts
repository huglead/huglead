import { prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { ROOT_LINE } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runSequences } from "../../src/engine/sequences/run-sequences.js";
import { holdTargetingChange } from "../../src/engine/targeting/send-change.js";
import { env } from "../../src/env.js";
import { changeProduct, storedProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { routeFetch } from "../helpers/fetch-routes.js";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import { endPlan } from "../helpers/organization-roster.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  actsOn,
  bringLead,
  closeSequenceWorld,
  NOON,
  openSequenceWorld,
  placeOf,
  SEQUENCE_FLAGS,
  type SequenceWorld,
  setAccountStatus,
  shareAccount,
  startSequence,
  stepOf,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadStep } = repositories;

const FLAGS_URL = "https://eu.i.posthog.com/flags?v=2";

let world: SequenceWorld;

async function edit(editingSince: Date | null): Promise<void> {
  const { campaignId } = world.campaign;
  await prisma.campaignSequence.update({ where: { campaignId }, data: { editingSince } });
}

async function setSenderIn(organizationId: string): Promise<void> {
  const { id: userId } = world.organization.admin;
  await prisma.organizationMember.updateMany({ where: { userId }, data: { organizationId } });
}

interface Stop {
  goOn: () => Promise<unknown>;
  stop: () => Promise<unknown>;
  what: string;
}

const inTheClaim: readonly Stop[] = [
  {
    goOn: async () => switchSequence(world, "running"),
    stop: async () => switchSequence(world, "paused"),
    what: "the sequence is paused",
  },
  {
    goOn: async () => edit(null),
    stop: async () => edit(new Date()),
    what: "its steps are being edited",
  },
  {
    goOn: async () => setAccountStatus(world, "running"),
    stop: async () => setAccountStatus(world, "disconnected"),
    what: "LinkedIn signed the sender out",
  },
];

const stops: readonly Stop[] = [
  ...inTheClaim,
  {
    goOn: async () => {
      env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;
    },
    stop: async () => {
      env.FEATURE_FLAGS_ON = ["send-from-huglead"];
    },
    what: "the flag is off",
  },
  {
    goOn: async () => {
      env.FEATURE_FLAGS_ON = SEQUENCE_FLAGS;
    },
    stop: async () => {
      env.FEATURE_FLAGS_ON = ["campaign-sequence"];
    },
    what: "sending is off",
  },
  {
    goOn: async () => {
      const { organizationId } = world.organization;
      await prisma.organizationSubscription.updateMany({
        where: { organizationId },
        data: { status: "active" },
      });
    },
    stop: async () => endPlan(world.organization),
    what: "the plan has ended",
  },
];

async function startWithLead(): Promise<LinkedinLead> {
  const to = await bringLead(world);
  await startSequence(world, stepsRightAway("visit", "follow"));

  return to;
}

function stopInTheClaim(stop: () => Promise<unknown>): void {
  const claim = leadStep.claim.bind(leadStep);
  vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
    await stop();
    return claim(step);
  });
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

describe("nothing goes out (integration)", () => {
  it.each(stops)("while $what, and nobody loses their place", async ({ goOn, stop }) => {
    const { clock } = world;
    const to = await startWithLead();
    const place = await placeOf(to);

    await stop();
    await clock.deliverDue();
    await clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(placeOf(to)).resolves.toEqual(place);

    await goOn();
    await clock.runCron();
    await clock.pass(time.TEN_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
  });

  it.each(inTheClaim)("when $what right before the claim", async ({ goOn, stop }) => {
    const { clock } = world;
    const to = await startWithLead();

    stopInTheClaim(stop);
    await clock.deliverDue();
    expect(leadStep.claim).toHaveBeenCalledTimes(1);
    await clock.pass(time.TEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual([]);

    await goOn();
    await clock.runCron();
    await clock.pass(time.TEN_MINUTES);

    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
  });

  it("when LinkedIn signs the sender out between the claim and the invitation", async () => {
    const { clock } = world;
    const to = await bringLead(world);
    const steps = stepsRightAway("connect");
    await startSequence(world, steps);
    const claim = leadStep.claim.bind(leadStep);
    vi.spyOn(leadStep, "claim").mockImplementationOnce(async (step) => {
      const isClaimed = await claim(step);
      await setAccountStatus(world, "disconnected");
      return isClaimed;
    });
    await clock.deliverDue();

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(stepOf(to, idAt(steps, 0))).resolves.toMatchObject({
      dueAt: new Date(NOON.getTime() + time.ONE_HOUR),
      state: "waiting",
    });

    await setAccountStatus(world, "running");
    await clock.pass(time.ONE_HOUR + time.TEN_MINUTES);
    expect(actsOn(world, to.person)).toEqual(["connect"]);
  });

  it("for a sender without the flag, while others with the same account go on", async () => {
    const other = await openSequenceWorld();
    const { unipile } = other;
    await shareAccount(other, world);
    const without = { ...world, unipile };
    const [first, second] = [await bringLead(without), await bringLead(other)];
    await startSequence(without, stepsRightAway("follow"));
    await startSequence(other, stepsRightAway("follow"));
    const leadId = { in: [first.lead.id, second.lead.id] };
    await prisma.leadStep.updateMany({ where: { leadId }, data: { handedOutAt: null } });
    sentJobs.length = 0;

    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = "phc_test";
    routeFetch(FLAGS_URL, async (request) => {
      const { distinct_id: userId } = Object(await request.json());
      const enabled = userId === other.organization.admin.id;
      const flags = SEQUENCE_FLAGS.map((key) => [key, { enabled, key }] as const);
      return Response.json({ flags: Object.fromEntries(flags) });
    });
    await other.clock.runCron();
    await other.clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(without, first.person)).toEqual([]);
    expect(actsOn(other, second.person)).toEqual(["follow"]);
  });

  it("once the sender has left the organization", async () => {
    const { clock } = world;
    const to = await startWithLead();
    const { id: elsewhere } = await prisma.organization.create({
      data: { name: "Elsewhere", slug: `elsewhere-${to.lead.id}` },
    });

    stopInTheClaim(async () => setSenderIn(elsewhere));
    await clock.deliverDue();
    await clock.pass(time.THIRTY_MINUTES);

    expect(actsOn(world, to.person)).toEqual([]);
    await prisma.organization.delete({ where: { id: elsewhere } });
  });

  it("to somebody the member wrote to since, who leaves the sequence", async () => {
    const { clock } = world;
    const to = await startWithLead();
    const { id: sendingAccountId } = await prisma.sendingAccount.findFirstOrThrow({
      where: { unipileAccountId: world.accountId },
    });

    await prisma.leadMessage.create({
      data: {
        channel: "direct",
        direction: "outgoing",
        kind: "first",
        leadId: to.lead.id,
        occurredAt: new Date(),
        organizationId: to.lead.organizationId,
        pressId: crypto.randomUUID(),
        sendTo: to.address,
        sendingAccountId,
        state: "sending",
        text: "Hi Odalys",
      },
    });
    await clock.deliverDue();
    await clock.pass(time.ONE_HOUR);

    expect(actsOn(world, to.person)).toEqual([]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
  });

  it.each(["replied", "meeting", "won", "hidden", "rejected"] as const)(
    "to a lead who is %s now",
    async (status) => {
      const { clock } = world;
      const to = await startWithLead();
      const { stepId } = await stepOf(to, (await placeOf(to))?.stepId ?? "");

      stopInTheClaim(async () =>
        prisma.lead.update({ where: { id: to.lead.id }, data: { status } }),
      );
      await clock.deliverDue();
      await clock.pass(time.THIRTY_MINUTES);

      expect(actsOn(world, to.person)).toEqual([]);
      await expect(stepOf(to, stepId)).resolves.toMatchObject({ state: "waiting" });
      await expect(placeOf(to)).resolves.toEqual(
        status === "replied" || status === "meeting"
          ? { endLine: ROOT_LINE, outcome: "replied", stepId: null }
          : { endLine: null, outcome: "stopped", stepId: null },
      );
    },
  );
}, 60_000);

describe("whom the founder skips by now (integration)", () => {
  const SKIPPED = "Orbit Labs";

  async function employ({ address, lead }: LinkedinLead, company: string): Promise<void> {
    const { id: personId } = await prisma.person.create({ data: { company, profileUrl: address } });
    await prisma.lead.update({ where: { id: lead.id }, data: { personId } });
  }

  async function applyChange(): Promise<void> {
    const { campaignId } = world.campaign;
    await world.clock.deliver({
      addedCompetitors: [],
      addedKeywords: [],
      campaignId,
      changedAt: new Date().toISOString(),
      haveTargetsChanged: false,
      productId: campaignId,
      removedCompetitors: [],
      removedKeywords: [],
      type: "targeting.apply",
    });
  }

  async function statusOf({ lead: { id } }: LinkedinLead): Promise<string> {
    return (await prisma.lead.findUniqueOrThrow({ where: { id } })).status;
  }

  it("leaves the sequence at once, and stays in the list", async () => {
    const [ready, contacted, other] = [
      await bringLead(world),
      await bringLead(world),
      await bringLead(world),
    ];
    await employ(ready, SKIPPED);
    await employ(contacted, SKIPPED);
    await employ(other, "Nova");
    await applyChange();
    await expect(placeOf(ready), "nobody is in a sequence yet").resolves.toBeNull();
    const { steps } = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(2) });
    await startSequence(world, steps);
    await world.clock.deliverDue();
    await world.clock.pass(time.THIRTY_MINUTES);
    await prisma.lead.update({
      where: { id: contacted.lead.id },
      data: { status: "contacted" },
    });
    await applyChange();
    await expect(placeOf(ready), "nothing is skipped yet").resolves.toMatchObject({
      outcome: null,
    });

    await changeProduct(world.campaign.campaignId, { exclusions: [SKIPPED] });
    await applyChange();

    const stopped = { outcome: "stopped", stepId: null };
    await expect(placeOf(ready)).resolves.toMatchObject(stopped);
    await expect(placeOf(contacted)).resolves.toMatchObject(stopped);
    await expect(placeOf(other)).resolves.toMatchObject({ outcome: null });
    await expect(statusOf(ready)).resolves.toBe("ready");
    await expect(statusOf(contacted)).resolves.toBe("contacted");

    await world.clock.pass(3 * time.ONE_DAY, 6 * time.ONE_HOUR);
    expect(actsOn(world, contacted.person)).toEqual(["visit"]);
    expect(actsOn(world, other.person)).toEqual(["visit", "follow"]);
  });

  it.each([
    { acts: ["visit"], exclusions: [], outcome: null, what: "stays in the sequence if they don't" },
    { acts: [], exclusions: [SKIPPED], outcome: "stopped", what: "leaves the sequence if they do" },
  ])(
    "waits until the founder has settled on skipping them, and $what",
    async ({ acts, exclusions, outcome }) => {
      const { campaignId } = world.campaign;
      const skip = async (names: string[]) => {
        await holdTargetingChange(await storedProduct(campaignId), { exclusions: names });
        await changeProduct(campaignId, { exclusions: names });
      };
      const to = await bringLead(world);
      await employ(to, SKIPPED);
      await skip([SKIPPED]);
      const { steps } = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(2) });
      await startSequence(world, steps);
      await world.clock.deliverDue();

      expect(actsOn(world, to.person)).toEqual([]);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome: null });

      await skip(exclusions);
      await world.clock.pass(time.ONE_HOUR);
      expect(actsOn(world, to.person)).toEqual(acts);
      await expect(placeOf(to)).resolves.toMatchObject({ outcome });
    },
  );

  it("gets no further step when Huglead learns only later where they work", async () => {
    await changeProduct(world.campaign.campaignId, { exclusions: [SKIPPED] });
    const to = await bringLead(world);
    const { steps } = addStep(stepsRightAway("visit"), "follow", { wait: waitOf(1) });
    await startSequence(world, steps);
    await world.clock.deliverDue();
    await employ(to, SKIPPED);
    await world.clock.pass(2 * time.ONE_DAY, 6 * time.ONE_HOUR);

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
    await expect(statusOf(to)).resolves.toBe("ready");
  });

  it("is looked for among every lead on a step, however many there are", async () => {
    const leads: LinkedinLead[] = [];

    for (let brought = 0; brought < 51; brought += 1) {
      leads.push(await bringLead(world));
    }

    await startSequence(world, addStep([], "visit", { wait: waitOf(2) }).steps);
    const last = leads.toSorted((one, other) => one.lead.id.localeCompare(other.lead.id)).at(-1);
    const to = last ?? expect.fail("Nobody was brought");
    await employ(to, SKIPPED);
    await changeProduct(world.campaign.campaignId, { exclusions: [SKIPPED] });
    await applyChange();

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "stopped" });
    await expect(
      prisma.sequenceLead.count({
        where: { outcome: null, leadId: { in: leads.map(({ lead }) => lead.id) } },
      }),
    ).resolves.toBe(50);
  });
}, 60_000);

describe("a job that comes at the wrong time (integration)", () => {
  it("does nothing for a step that isn't due, isn't handed out or is gone", async () => {
    const { clock } = world;
    const to = await startWithLead();
    const { id: leadStepId } = await stepOf(to, (await placeOf(to))?.stepId ?? "");
    const job = { leadStepId, type: "sequence.step" } as const;

    for (const change of [
      { dueAt: new Date(Date.now() + time.ONE_MINUTE), handedOutAt: new Date() },
      { dueAt: new Date(), handedOutAt: null },
    ]) {
      await prisma.leadStep.update({ where: { id: leadStepId }, data: change });
      await clock.deliver(job);
    }

    await prisma.sequenceLead.delete({ where: { leadId: to.lead.id } });
    await clock.deliver(job);

    expect(actsOn(world, to.person)).toEqual([]);
    expect(world.unipile.requests).toEqual([]);
  });

  it("gives the place back that it took", async () => {
    const { accountId, clock } = world;
    const to = await startWithLead();
    stopInTheClaim(async () => switchSequence(world, "paused"));
    await clock.deliverDue();
    await switchSequence(world, "running");
    await clock.pass(time.TEN_MINUTES);

    const { providerUserId } = await prisma.sendingAccount.findFirstOrThrow({
      where: { unipileAccountId: accountId },
    });
    const { readClaim } = await import("../../src/lib/claims.js");
    const places = [1, 2].map(async (place) =>
      readClaim(`sending:visit:${providerUserId ?? ""}:${String(place)}`),
    );

    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
    await expect(Promise.all(places)).resolves.toEqual([expect.any(String), null]);
  });
}, 60_000);

describe("a run of all sequences (integration)", () => {
  it("leaves a lead alone whose step isn't in the sequence", async () => {
    const [gone, to] = [await bringLead(world), await bringLead(world)];
    await startSequence(world, stepsRightAway("visit", "follow"));
    const stepId = crypto.randomUUID();
    const where = { leadId: gone.lead.id };
    await prisma.leadStep.updateMany({ where, data: { doneAt: NOON, state: "done", stepId } });
    await prisma.sequenceLead.updateMany({ where, data: { stepId } });

    await world.clock.deliverDue();
    await world.clock.pass(time.THIRTY_MINUTES);

    await expect(placeOf(gone)).resolves.toMatchObject({ outcome: null, stepId });
    expect(actsOn(world, to.person)).toEqual(["visit", "follow"]);
  });

  it("goes on with the others when one of them fails", async () => {
    const other = await openSequenceWorld();
    const { sequenceLead } = repositories;
    const enter = sequenceLead.enter.bind(sequenceLead);
    const [first, second] = [await bringLead(world), await bringLead(other)];
    await startSequence(world, stepsRightAway("visit"));
    await startSequence(other, stepsRightAway("visit"));
    const where = { leadId: { in: [first.lead.id, second.lead.id] } };
    await prisma.leadStep.deleteMany({ where });
    await prisma.sequenceLead.deleteMany({ where });

    vi.spyOn(sequenceLead, "enter").mockImplementation(async (sequence, ...rest) => {
      if (sequence.campaignId === world.campaign.campaignId) {
        throw new Error("The database is busy");
      }

      return enter(sequence, ...rest);
    });
    await runSequences();

    await expect(placeOf(first)).resolves.toBeNull();
    await expect(placeOf(second)).resolves.not.toBeNull();
  });
}, 60_000);
