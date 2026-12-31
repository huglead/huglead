import { prisma } from "@huglead/db";
import { limits, time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCampaign } from "../helpers/campaign-product.js";
import type { LinkedinLead } from "../helpers/lead-linkedin.js";
import { addStep, idAt, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  actsOf,
  actsOn,
  bringLead,
  closeSequenceWorld,
  mostInADay,
  NOON,
  openSequenceWorld,
  type SequenceAction,
  type SequenceWorld,
  startSequence,
  stepOf,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

let world: SequenceWorld;

async function bringLeads(to: SequenceWorld, count: number): Promise<LinkedinLead[]> {
  const leads: LinkedinLead[] = [];

  for (let brought = 0; brought < count; brought += 1) {
    leads.push(await bringLead(to));
  }

  await prisma.lead.updateMany({
    where: { id: { in: leads.map(({ lead }) => lead.id) } },
    data: { campaignId: to.campaign.campaignId },
  });

  return leads;
}

/** Another campaign that sends from the same account. */
async function openSecondCampaign(): Promise<SequenceWorld> {
  const { campaign } = world;
  const { campaignId: id, organizationId } = campaign;
  const { campaignId } = await addCampaign({ id, organizationId });

  return { ...world, campaign: { ...campaign, campaignId } };
}

/** Leaves the steps of the second campaign waiting behind those of the first. */
async function startBehind(
  ahead: number,
  behind: number,
  steps: { ahead: SequenceStep[]; behind: SequenceStep[] },
): Promise<{ leads: LinkedinLead[]; second: SequenceWorld }> {
  const { clock } = world;
  await bringLeads(world, ahead);
  await startSequence(world, steps.ahead);
  await clock.deliverDue();
  await clock.pass(time.ONE_MINUTE);
  const second = await openSecondCampaign();
  const leads = await bringLeads(second, behind);
  await startSequence(second, steps.behind);
  await clock.deliverDue();

  return { leads, second };
}

function timesOf(action: SequenceAction, leads: readonly LinkedinLead[]): number[] {
  const people = new Set(leads.map(({ person }) => person.id));

  return actsOf(world.unipile, action)
    .filter(({ personId }) => people.has(personId))
    .map(({ at }) => at);
}

function leastApart(times: readonly number[]): number {
  return Math.min(...times.slice(1).map((at, index) => at - (times[index] ?? 0)));
}

beforeEach(async () => {
  world = await openSequenceWorld({ copies: 2, crons: 2 });
});

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("whoever waits moves up when places free up (integration)", () => {
  it("behind 130 leads of another campaign that is paused, and still waits their own time", async () => {
    const { clock, unipile } = world;
    const visit = stepsRightAway("visit");
    const { id: followId, steps } = addStep(visit, "follow", { wait: waitOf(1, "hours") });
    const { leads, second } = await startBehind(130, 3, { ahead: visit, behind: steps });
    await clock.pass(time.TEN_MINUTES);

    expect(timesOf("visit", leads)).toEqual([]);
    const planned = await prisma.leadStep.findMany({
      where: { campaignId: second.campaign.campaignId },
    });
    expect(planned).toHaveLength(3);
    expect(Math.min(...planned.map(({ dueAt }) => dueAt.getTime()))).toBeGreaterThan(
      NOON.getTime() + 2 * time.ONE_DAY,
    );

    await switchSequence(world, "paused");
    const pausedAt = Date.now();
    const before = actsOf(unipile, "visit").length;
    await clock.pass(3 * time.FIVE_MINUTES);

    const visited = timesOf("visit", leads);
    expect(visited).toHaveLength(3);
    expect(actsOf(unipile, "visit")).toHaveLength(before + 3);
    expect(leastApart(actsOf(unipile, "visit").map(({ at }) => at))).toBeGreaterThan(
      time.ONE_MINUTE,
    );

    await clock.pass(pausedAt + time.ONE_HOUR - Date.now());
    expect(timesOf("follow", leads)).toEqual([]);
    await clock.pass(time.THIRTY_MINUTES);
    expect(timesOf("follow", leads)).toHaveLength(3);

    for (const to of leads) {
      const { waitsUntil } = await stepOf(to, followId);
      const [visitedAt = 0, followedAt = 0] = [
        ...timesOf("visit", [to]),
        ...timesOf("follow", [to]),
      ];
      expect(followedAt).toBeGreaterThanOrEqual(waitsUntil.getTime());
      expect(followedAt - visitedAt).toBeGreaterThanOrEqual(time.ONE_HOUR);
    }
  });

  it.each(["hidden", "rejected", "won"] as const)(
    "behind leads of the same campaign who are %s now",
    async (status) => {
      const { campaign, clock, unipile } = world;
      const limit = limits.MAX_CONNECTION_REQUESTS_PER_DAY;
      const others = await bringLeads(world, 3 * limit);
      const steps = stepsRightAway("connect");
      await startSequence(world, steps);
      await clock.deliverDue();
      await clock.pass(time.TEN_MINUTES);
      const [last] = await bringLeads(world, 1);
      await clock.pass(time.TEN_MINUTES);
      expect(actsOf(unipile, "connect")).toHaveLength(limit);

      if (last === undefined) {
        throw new Error("Nobody joined");
      }

      const { dueAt } = await stepOf(last, idAt(steps, 0));
      expect(dueAt.getTime()).toBeGreaterThan(NOON.getTime() + 2 * time.ONE_DAY);

      const asked = new Set(actsOf(unipile, "connect").map(({ personId }) => personId));
      const waiting = others.filter(({ person }) => !asked.has(person.id));
      await prisma.lead.updateMany({
        where: { campaignId: campaign.campaignId, id: { in: waiting.map(({ lead }) => lead.id) } },
        data: { status },
      });
      await clock.pass(time.ONE_DAY - time.TEN_MINUTES, time.ONE_HOUR);
      await clock.pass(time.THIRTY_MINUTES);

      expect(actsOf(unipile, "connect")).toHaveLength(limit + 1);
      expect(actsOn(world, last.person)).toEqual(["connect"]);
    },
  );

  it("one by one and within the limit, when a day's places are taken", async () => {
    const { clock, unipile } = world;
    const limit = limits.MAX_CONNECTION_REQUESTS_PER_DAY;
    const connect = stepsRightAway("connect");
    const { leads } = await startBehind(3 * limit, 12, { ahead: connect, behind: connect });
    await clock.pass(time.THIRTY_MINUTES);
    await switchSequence(world, "paused");
    await clock.pass(time.ONE_DAY - time.ONE_HOUR, time.ONE_HOUR);
    expect(timesOf("connect", leads)).toEqual([]);

    await clock.pass(4 * time.ONE_HOUR);
    const invited = timesOf("connect", leads);
    expect(invited).toHaveLength(limit);
    expect(leastApart(invited)).toBeGreaterThanOrEqual(time.TEN_MINUTES - time.ONE_SECOND);

    await clock.pass(time.ONE_DAY, time.ONE_HOUR);
    expect(timesOf("connect", leads)).toHaveLength(leads.length);
    expect(mostInADay(actsOf(unipile, "connect"))).toBe(limit);
  });

  it("without doing anything early or twice when an old job comes as well", async () => {
    const { clock } = world;
    const limit = limits.MAX_CONNECTION_REQUESTS_PER_DAY;
    const connect = stepsRightAway("connect");
    const { leads } = await startBehind(2 * limit, 1, { ahead: connect, behind: connect });
    const [to] = leads;

    if (to === undefined) {
      throw new Error("Nobody waits");
    }

    const { id: leadStepId } = await stepOf(to, idAt(connect, 0));
    const deliverOldJob = async () => clock.deliver({ leadStepId, type: "sequence.step" });
    await clock.pass(time.THIRTY_MINUTES);
    await deliverOldJob();
    await switchSequence(world, "paused");
    await clock.pass(time.TEN_MINUTES);
    await deliverOldJob();
    expect(actsOn(world, to.person)).toEqual([]);

    const { dueAt } = await stepOf(to, idAt(connect, 0));
    expect(dueAt.getTime()).toBeLessThan(NOON.getTime() + time.ONE_DAY + time.TEN_MINUTES);
    const handedOutAt = new Date(dueAt.getTime() - 2 * time.ONE_MINUTE);
    await clock.pass(handedOutAt.getTime() - Date.now() - time.TEN_MINUTES, time.ONE_HOUR);
    await clock.pass(time.TEN_MINUTES);
    await expect(stepOf(to, idAt(connect, 0))).resolves.toMatchObject({
      handedOutAt,
      state: "waiting",
    });
    await deliverOldJob();
    expect(actsOn(world, to.person)).toEqual([]);

    vi.setSystemTime(dueAt.getTime() + time.ONE_SECOND);
    await Promise.all([deliverOldJob(), clock.deliverDue()]);
    await clock.pass(time.ONE_HOUR);
    expect(actsOn(world, to.person)).toEqual(["connect"]);
  });
}, 60_000);
