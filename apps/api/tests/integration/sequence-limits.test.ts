import { prisma } from "@huglead/db";
import { limits, time } from "@huglead/shared/constants";
import { sequenceDailyLimits } from "@huglead/shared/sequence";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leadMessageService } from "../../src/services/index.js";
import { seenProfile } from "../helpers/lead-linkedin.js";
import { idAt, stepsRightAway } from "../helpers/sequence-steps.js";
import {
  actsOf,
  bringLead,
  closeSequenceWorld,
  mostInADay,
  NOON,
  openSequenceWorld,
  type SequenceWorld,
  shareAccount,
  startSequence,
  switchSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

let world: SequenceWorld;

async function bringLeads(count: number): Promise<void> {
  for (let brought = 0; brought < count; brought += 1) {
    await bringLead(world);
  }
}

async function inviteByHand(): Promise<void> {
  const { campaign, clock, unipile } = world;
  const { lead, ...to } = await bringLead(world);
  const before = unipile.linkedin.requests.length;
  await leadMessageService.requestConnection(
    { leadId: lead.id, organizationId: lead.organizationId, userId: campaign.userId },
    seenProfile(to),
  );
  await clock.deliverDue();
  expect(unipile.linkedin.requests).toHaveLength(before + 1);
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

describe("no account does more in 24 hours than its limit (integration)", () => {
  it("with invitations by hand before and in between, which come first", async () => {
    const { clock, unipile } = world;
    await inviteByHand();
    await inviteByHand();
    await bringLeads(12);
    await startSequence(world, stepsRightAway("connect"));
    await clock.deliverDue();
    await clock.pass(time.TEN_MINUTES);
    await inviteByHand();
    await clock.pass(time.THIRTY_MINUTES);

    const requests = () => actsOf(unipile, "connect");
    const limit = limits.MAX_CONNECTION_REQUESTS_PER_DAY;
    expect(requests()).toHaveLength(limit);

    await clock.pass(time.ONE_DAY - time.ONE_HOUR, 2 * time.ONE_HOUR);
    expect(requests()).toHaveLength(limit);
    await clock.pass(3 * time.ONE_HOUR, time.THIRTY_MINUTES);

    expect(requests()).toHaveLength(15);
    expect(mostInADay(requests())).toBe(limit);
  });

  it.each(["like", "follow", "connect"] as const)(
    "even when more jobs to %s come than there are places",
    async (action) => {
      const { clock, unipile } = world;
      const { count: limit } = sequenceDailyLimits[action];
      const steps = stepsRightAway(action);
      await bringLeads(limit + 2);
      await startSequence(world, steps);
      const stepId = idAt(steps, 0);
      await prisma.leadStep.updateMany({
        where: { stepId },
        data: { dueAt: NOON, handedOutAt: NOON },
      });

      for (const { id: leadStepId } of await prisma.leadStep.findMany({ where: { stepId } })) {
        vi.setSystemTime(Date.now() + time.ONE_MINUTE);
        await clock.deliver({ leadStepId, type: "sequence.step" });
      }

      expect(actsOf(unipile, action)).toHaveLength(limit);
      const waiting = await prisma.leadStep.findMany({ where: { state: "waiting", stepId } });
      const freesAt = new Date(NOON.getTime() + time.ONE_DAY + time.ONE_MINUTE);
      expect(waiting).toMatchObject([
        { dueAt: freesAt, handedOutAt: null, tries: 0 },
        { dueAt: freesAt, handedOutAt: null, tries: 0 },
      ]);
    },
  );

  it("counts the same LinkedIn account in two organizations once", async () => {
    const other = await openSequenceWorld();
    const { accountId, unipile } = other;
    await shareAccount(other, world);
    const first = { ...world, unipile };

    for (let lead = 0; lead < 12; lead += 1) {
      await bringLead(lead % 2 === 0 ? first : other);
    }

    unipile.accounts.set(first.accountId, unipile.accountOf(accountId));
    await startSequence(first, stepsRightAway("connect"));
    await startSequence(other, stepsRightAway("connect"));
    await other.clock.pass(time.ONE_HOUR);

    expect(actsOf(unipile, "connect")).toHaveLength(limits.MAX_CONNECTION_REQUESTS_PER_DAY);
  });

  it("nor after Pause and Resume", async () => {
    const { clock, unipile } = world;
    await bringLeads(12);
    await startSequence(world, stepsRightAway("connect"));
    await clock.pass(time.THIRTY_MINUTES);
    await switchSequence(world, "paused");
    await clock.pass(time.TEN_MINUTES);
    await switchSequence(world, "running");
    await clock.pass(time.THIRTY_MINUTES);

    expect(actsOf(unipile, "connect")).toHaveLength(limits.MAX_CONNECTION_REQUESTS_PER_DAY);
  });
}, 60_000);
