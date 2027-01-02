import { type Person, prisma } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { newSignal } from "../helpers/engine-source.js";
import { passDays } from "../helpers/sequence-incoming.js";
import { addStep, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  emailsTo,
  openTextWorld,
  runSteps,
  type TextLead,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import { closeSequenceWorld, NOON, placeOf } from "../helpers/sequence-world.js";

interface LateAccount {
  account: Partial<Person>;
  emails: number;
  outcome: "stopped" | null;
  postedAt: Date[];
  what: string;
}

const JOINED_AT = new Date(NOON.getTime() - 35 * time.ONE_DAY);
const WHEN_NEW = new Date(NOON.getTime() - 10 * time.ONE_DAY);
const WHEN_OLDER = new Date(NOON.getTime() - time.ONE_DAY);
const THROWAWAY = { redditJoinedAt: JOINED_AT, redditKarma: 9, redditKarmaReadAt: NOON };

let world: TextWorld;

async function bringFromReddit([shownAt, ...laterAt]: readonly Date[]): Promise<TextLead> {
  const to = await bringTextLead(world);
  const { id: leadId, organizationId } = to.lead;
  const { campaignId } = world.campaign;
  const profileUrl = `https://reddit.com/user/odalys-${leadId}`;

  const post = async (postedAt: Date | undefined): Promise<string> => {
    const { id: signalId } = await prisma.signal.create({
      data: {
        ...newSignal(randomUUID(), { authorProfileUrl: profileUrl, postedAt }),
        source: "reddit",
      },
    });
    await prisma.signalGrade.create({
      data: {
        campaignId,
        leadId,
        organizationId,
        productId: campaignId,
        score: 80,
        signalId,
      },
    });

    return signalId;
  };

  const topSignalId = await post(shownAt);
  await Promise.all(laterAt.map(post));
  const { id: personId } = await prisma.person.create({ data: { profileUrl } });
  await prisma.lead.update({
    data: { personId, personKey: profileUrl, topSignalId },
    where: { id: leadId },
  });

  return to;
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

describe("a contacted lead whose Reddit account is read late (integration)", () => {
  it.each<LateAccount>([
    {
      account: { redditSuspended: true },
      emails: 1,
      outcome: "stopped",
      postedAt: [WHEN_OLDER],
      what: "gets no further step when it is suspended",
    },
    {
      account: THROWAWAY,
      emails: 1,
      outcome: "stopped",
      postedAt: [WHEN_NEW],
      what: "gets no further step when it is a throwaway",
    },
    {
      account: THROWAWAY,
      emails: 2,
      outcome: null,
      postedAt: [WHEN_NEW, WHEN_OLDER],
      what: "gets the next step when they posted again once it was older",
    },
  ])("$what, and stays in the list", async ({ account, emails, outcome, postedAt }) => {
    const to = await bringFromReddit(postedAt);
    const { id: leadId } = to.lead;
    const { steps } = addStep(stepsRightAway("email"), "email", { wait: waitOf(1) });
    await runSteps(world, addStep(steps, "email", { wait: waitOf(9) }).steps);
    expect(emailsTo(world, to)).toHaveLength(1);

    await prisma.person.updateMany({ data: account, where: { leads: { some: { id: leadId } } } });
    await world.clock.deliver({ leadId, news: [], type: "lead.recheck" });
    await passDays(world, 3, 6 * time.ONE_HOUR);

    expect(emailsTo(world, to)).toHaveLength(emails);
    await expect(placeOf(to)).resolves.toMatchObject({ outcome });
    await expect(prisma.lead.findUnique({ where: { id: leadId } })).resolves.toMatchObject({
      status: "contacted",
    });
  });
}, 60_000);
