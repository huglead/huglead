import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { LeadStepRepository } from "../../src/repositories/lead-step.repository.js";
import type { ReachablePerson } from "../../src/repositories/reached-elsewhere.js";
import type { RunningSteps } from "../../src/repositories/running-sequence.js";
import { SequenceLeadRepository } from "../../src/repositories/sequence-lead.repository.js";
import { seedLead, seedPerson } from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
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

const EMAIL = "robin@orbit.example";
const PROFILE = "https://linkedin.com/in/robin";
const SAMS_PROFILE = "https://linkedin.com/in/sam";

type Known = Pick<ReachablePerson, "emailAddress" | "profileAddress">;

type Claim = Omit<Parameters<LeadStepRepository["claim"]>[0], "person"> & { person: Known };
type StepData = Partial<Prisma.LeadStepUncheckedCreateInput>;

const ROBIN = { emailAddress: EMAIL, profileAddress: PROFILE };
const SAM = { emailAddress: "sam@orbit.example", profileAddress: SAMS_PROFILE };
const BY_EMAIL_ALONE = { ...ROBIN, profileAddress: null };
const BY_PROFILE_ALONE = { ...ROBIN, emailAddress: null };
const BY_EMAIL: StepData = { emailAddress: EMAIL, knownEmailAddress: EMAIL };
const BY_PROFILE: StepData = { knownProfileAddress: PROFILE, personAddress: PROFILE };

const OWN = { leadId: "l_1", organizationId: "o_1" };
const OF_ROBIN = { emails: [EMAIL], links: [PROFILE] };

let sequence: RunningSteps;

function places(): SequenceLeadRepository {
  return new SequenceLeadRepository(d1.client);
}

function personOf(leadId: string, known: Known, others: readonly string[] = []): ReachablePerson {
  const ofLead = (id: string) => ({
    addresses: [known.emailAddress, known.profileAddress].filter((address) => address !== null),
    leadId: id,
    profileAddress: known.profileAddress,
  });

  return { ...known, ...ofLead(leadId), others: others.map(ofLead) };
}

async function claim(
  leadId: string,
  { person = ROBIN, ...change }: Partial<Claim> = {},
  others: readonly string[] = [],
): Promise<boolean> {
  return new LeadStepRepository(d1.client).claim({
    changeId: sequence.changeId,
    claimedAt: NOW,
    handsFreeSince: minutesFromNow(-20),
    id: `s_${leadId}`,
    leadStatuses: ["ready", "contacted"],
    person: personOf(leadId, person, others),
    personAddress: null,
    postId: null,
    sendingAccountId: "a_1",
    text: null,
    ...change,
  });
}

async function isStopped(
  leadId: string,
  person: Known = ROBIN,
  others: readonly string[] = [],
  at: Date = NOW,
): Promise<boolean> {
  return places().stopReachedElsewhere(personOf(leadId, person, others), at);
}

async function seedReached(leadId: string, data: StepData): Promise<void> {
  await seedAtStep(d1.client, leadId, { claimedAt: minutesFromNow(-60), state: "done", ...data });
}

async function seedStepBefore(leadId: string, data: StepData): Promise<void> {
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
      ...data,
    },
  });
}

async function seedElsewhere(data: StepData): Promise<void> {
  await seedRunning(d1.client, "2");
  await seedLead(d1.client, "l_2", { organizationId: "o_2", productId: "p_2" });
  await seedStepBefore("l_2", { campaignId: "p_2", claimedAt: minutesFromNow(-60), ...data });
}

beforeEach(async () => {
  sequence = await seedRunning(d1.client, "1");
});

describe("a person behind two leads of an organization", () => {
  it.each<[string, Partial<Claim>]>([
    [
      "their mailbox",
      {
        person: BY_EMAIL_ALONE,
        text: { emailAddress: "Robin@Orbit.example", lastReplyId: null },
      },
    ],
    ["their profile", { person: BY_PROFILE_ALONE, personAddress: PROFILE }],
  ])("is reached at %s by one of two claims at the same moment", async (_where, change) => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2");
    const claims = await Promise.all([claim("l_1", change), claim("l_2", change)]);

    expect(claims.toSorted()).toEqual([false, true]);
    await expect(d1.client.leadStep.count({ where: { state: "doing" } })).resolves.toBe(1);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["a step went to their mailbox", async () => seedReached("l_2", BY_EMAIL)],
    ["a step went to their profile", async () => seedReached("l_2", BY_PROFILE)],
    [
      "a step went to the link LinkedIn gives them",
      async () =>
        seedReached("l_2", {
          knownEmailAddress: EMAIL,
          knownProfileAddress: "https://linkedin.com/in/ACoAAB_robin",
        }),
    ],
    [
      "a step went to the mailbox they share with a colleague",
      async () => seedReached("l_2", { ...BY_EMAIL, knownProfileAddress: SAMS_PROFILE }),
    ],
    [
      "a step is on its way to them",
      async () => seedReached("l_2", { ...BY_PROFILE, state: "doing" }),
    ],
    [
      "a member wrote to their profile",
      async () => {
        await seedReady(d1.client, "l_2");
        await seedMessageTo(d1.client, "l_2", { sendTo: PROFILE });
      },
    ],
    [
      "a member wrote to their mailbox",
      async () => {
        await seedReady(d1.client, "l_2");
        await seedMessageTo(d1.client, "l_2", { channel: "email", sendTo: "Robin@Orbit.example" });
      },
    ],
  ])("is left alone by the other lead once %s", async (_what, reach) => {
    await seedAtStep(d1.client, "l_1");
    await reach();

    await expect(claim("l_1")).resolves.toBe(false);
    await expect(isStopped("l_1")).resolves.toBe(true);
    await expect(isStopped("l_1", ROBIN, [], minutesFromNow(1))).resolves.toBe(false);
    await expect(
      d1.client.sequenceLead.findUnique({ where: { leadId: "l_1" } }),
    ).resolves.toMatchObject({
      canUndoUntil: null,
      endedAt: NOW,
      outcome: "stopped",
      stepId: null,
      stoppedStepId: VISIT.id,
    });
  });

  it.each<[string, () => Promise<unknown>, Known?]>([
    ["they are somebody else", async () => seedReached("l_2", BY_EMAIL), SAM],
    [
      "a colleague who reads the same mailbox was only visited",
      async () =>
        seedReached("l_2", {
          knownEmailAddress: EMAIL,
          knownProfileAddress: SAMS_PROFILE,
          personAddress: SAMS_PROFILE,
        }),
    ],
    ["the step only waits", async () => seedReached("l_2", { ...BY_EMAIL, state: "waiting" })],
    ["the email came back", async () => seedReached("l_2", { ...BY_EMAIL, answer: "bounced" })],
    ["another organization reached them", async () => seedElsewhere(BY_EMAIL)],
    [
      "a member's email to them came back",
      async () => {
        await seedReady(d1.client, "l_2");
        await seedMessageTo(d1.client, "l_2", { sendTo: PROFILE, state: "bounced" });
      },
    ],
    [
      "a member of another organization wrote to them",
      async () => {
        await seedElsewhere({});
        await seedMessageTo(d1.client, "l_2", { organizationId: "o_2", sendTo: PROFILE });
      },
    ],
  ])("hears from the other lead while %s", async (_what, happen, person = ROBIN) => {
    await seedAtStep(d1.client, "l_1");
    await happen();

    await expect(isStopped("l_1", person)).resolves.toBe(false);
    await expect(claim("l_1", { person })).resolves.toBe(true);
  });

  it.each<[string, Partial<Claim>, Partial<Claim>]>([
    [
      "their mailbox, after a visit by the one that knows both",
      { personAddress: PROFILE },
      { person: BY_EMAIL_ALONE, text: { emailAddress: EMAIL, lastReplyId: null } },
    ],
    [
      "both, after an email by the one that knows the mailbox alone",
      { person: BY_EMAIL_ALONE, text: { emailAddress: EMAIL, lastReplyId: null } },
      { personAddress: PROFILE },
    ],
    [
      "their profile, after an email by the one that knows both",
      { text: { emailAddress: EMAIL, lastReplyId: null } },
      { person: BY_PROFILE_ALONE, personAddress: PROFILE },
    ],
  ])("is left alone by the lead that knows %s", async (_what, first, second) => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2");
    await expect(claim("l_1", first)).resolves.toBe(true);

    await expect(claim("l_2", second)).resolves.toBe(false);
    await expect(isStopped("l_2", second.person)).resolves.toBe(true);
    await expect(isStopped("l_1", first.person), "the first one goes on").resolves.toBe(false);
  });

  it("is left alone by a lead that comes after their answer, at whichever address", async () => {
    await seedAtStep(d1.client, "l_1");
    await claim("l_1", { personAddress: PROFILE });
    await d1.client.leadStep.updateMany({ data: { answer: "replied", state: "done" } });
    await d1.client.lead.update({ where: { id: "l_1" }, data: { status: "replied" } });
    await seedAtStep(d1.client, "l_2");

    await expect(
      claim("l_2", { person: BY_EMAIL_ALONE, text: { emailAddress: EMAIL, lastReplyId: null } }),
    ).resolves.toBe(false);
  });

  it.each<[string, StepData, StepData]>([
    ["their profile", BY_PROFILE, { ...BY_EMAIL, knownProfileAddress: PROFILE }],
    ["their mailbox", BY_EMAIL, { ...BY_PROFILE, knownEmailAddress: EMAIL }],
  ])(
    "hears nothing more from a lead that only reached %s, where another has reached them elsewhere",
    async (_where, own, others) => {
      await seedAtStep(d1.client, "l_1");
      await seedStepBefore("l_1", { claimedAt: minutesFromNow(-90), ...own });
      await seedReached("l_2", others);

      await expect(claim("l_1")).resolves.toBe(false);
    },
  );

  it("goes on hearing from the lead that reached them first, until they answer the other", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedStepBefore("l_1", { claimedAt: minutesFromNow(-90), ...BY_PROFILE });
    await seedReached("l_2", BY_PROFILE);

    await expect(isStopped("l_2")).resolves.toBe(true);
    await expect(isStopped("l_1")).resolves.toBe(false);
    await d1.client.lead.update({ where: { id: "l_2" }, data: { status: "replied" } });
    await expect(claim("l_1")).resolves.toBe(false);

    await d1.client.leadStep.updateMany({
      data: { answer: "replied", leftAt: NOW },
      where: { leadId: "l_1", state: "done" },
    });
    await expect(claim("l_1"), "they answered this one, too").resolves.toBe(true);
  });

  it("is looked up from indexes", async () => {
    await seedAtStep(d1.client, "l_1");
    const plans = [
      ...(await readPlans(d1, async () => claim("l_1"), "UPDATE")),
      ...(await readPlans(d1, async () => isStopped("l_1"), "UPDATE")),
      ...(await readPlans(d1, async () => places().listOfPerson(OWN, OF_ROBIN))),
      ...(await readPlans(d1, async () => places().listMaybeReached(OWN, OF_ROBIN))),
    ];

    expect(plans).toHaveLength(4);
    expect(plans.flat().filter((step) => /^SCAN (?!r$|\w VIRTUAL)/u.test(step))).toEqual([]);

    for (const plan of plans.slice(0, 2)) {
      expect(plan).toContain(
        "SEARCH o USING INDEX lead_step_knownEmailAddress_idx (knownEmailAddress=?)",
      );
      expect(plan).toContain(
        "SEARCH o USING INDEX lead_step_knownProfileAddress_idx (knownProfileAddress=?)",
      );
      expect(plan).toContain(
        "SEARCH h USING INDEX lead_message_organizationId_idx (organizationId=?)",
      );
    }

    expect(plans[0], "messages by hand are looked up by their lead").toContain(
      "SEARCH m USING INDEX lead_message_leadId_occurredAt_idx (leadId=? AND occurredAt>?)",
    );
    expect(plans[3]).toEqual(
      expect.arrayContaining([
        "SEARCH lead USING INDEX lead_organizationId_status_topScore_idx (organizationId=? AND status=?)",
        "SEARCH h USING INDEX lead_message_organizationId_idx (organizationId=?)",
        "SEARCH q USING INDEX sequence_lead_campaignId_stepId_idx (campaignId=?)",
      ]),
    );
  });
});

describe("the other leads of a person who replied", () => {
  async function listed(): Promise<string[]> {
    return (await places().listOfPerson(OWN, OF_ROBIN)).toSorted();
  }

  it("are those on a step whose typed or stored details are theirs", async () => {
    await seedPerson(d1.client, "author", { linkedinUrl: PROFILE });
    await seedPerson(d1.client, "contact", { email: "Robin@Orbit.example" });
    const details = {
      by_author: { personId: "author" },
      by_contact: { contactPersonId: "contact" },
      by_email: { editedEmail: ` <${EMAIL}>` },
      by_link: { editedLinkedinUrl: PROFILE },
      l_1: { editedEmail: EMAIL },
      somebody: { editedEmail: "sam@orbit.example" },
    } as const;

    for (const [leadId, data] of Object.entries(details)) {
      await seedAtStep(d1.client, leadId);
      await d1.client.lead.update({ where: { id: leadId }, data });
    }

    await expect(listed()).resolves.toEqual(["by_author", "by_contact", "by_email", "by_link"]);
    await places().stopLeads(["by_author"], NOW);
    await d1.client.leadStep.updateMany({
      data: { answer: "replied" },
      where: { leadId: "by_contact" },
    });
    await expect(listed()).resolves.toEqual(["by_email", "by_link"]);
  });

  it("are none of another organization", async () => {
    await seedRunning(d1.client, "2");
    await seedLead(
      d1.client,
      "l_2",
      { organizationId: "o_2", productId: "p_2" },
      { editedEmail: EMAIL, status: "ready" },
    );
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_2", enteredAt: NOW, leadId: "l_2", stepId: VISIT.id },
    });

    await expect(listed()).resolves.toEqual([]);
  });

  it("are stopped where they stand, and nobody who is through", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedAtStep(d1.client, "l_2");
    await seedAtStep(d1.client, "l_3");
    await d1.client.sequenceLead.update({
      data: { endedAt: minutesFromNow(-5), endLine: "root", outcome: "quiet", stepId: null },
      where: { leadId: "l_2" },
    });
    await places().stopLeads(["l_1", "l_2"], NOW);

    await expect(
      d1.client.sequenceLead.findMany({
        orderBy: { leadId: "asc" },
        select: { endedAt: true, outcome: true, stepId: true, stoppedStepId: true },
      }),
    ).resolves.toEqual([
      { endedAt: NOW, outcome: "stopped", stepId: null, stoppedStepId: VISIT.id },
      { endedAt: minutesFromNow(-5), outcome: "quiet", stepId: null, stoppedStepId: null },
      { endedAt: null, outcome: null, stepId: VISIT.id, stoppedStepId: null },
    ]);
  });
});

describe("another lead that is known to be the same person by now", () => {
  const byEmail: StepData = { emailAddress: EMAIL, knownEmailAddress: EMAIL };
  const answered = { answer: "replied", leftAt: NOW, state: "done" } as const;

  async function isLeftAlone(): Promise<boolean> {
    const isClaimed = await claim("l_1", { person: BY_EMAIL_ALONE }, ["l_2"]);
    const isLeft = await isStopped("l_1", BY_EMAIL_ALONE, ["l_2"]);
    expect(isLeft).toBe(!isClaimed);

    return isLeft;
  }

  it.each<[string, () => Promise<unknown>]>([
    ["reached them before the address was known", async () => seedReached("l_2", BY_PROFILE)],
    ["was marked as contacted", async () => seedReady(d1.client, "l_2", { status: "contacted" })],
    [
      "was turned down after it was marked as sent",
      async () => seedReady(d1.client, "l_2", { sentChannel: "direct", status: "rejected" }),
    ],
    [
      "was written to somewhere else",
      async () => {
        await seedReady(d1.client, "l_2");
        await seedMessageTo(d1.client, "l_2", { sendTo: "https://x.com/robin" });
      },
    ],
    ["has answered", async () => seedReady(d1.client, "l_2", { status: "meeting" })],
  ])("silences this one once it %s", async (_what, happen) => {
    await seedAtStep(d1.client, "l_1");
    await happen();

    await expect(isLeftAlone()).resolves.toBe(true);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["has reached nobody", async () => seedAtStep(d1.client, "l_2")],
    [
      "had its message returned",
      async () => {
        await seedReady(d1.client, "l_2");
        await seedMessageTo(d1.client, "l_2", { state: "bounced" });
      },
    ],
  ])("leaves this one alone while it %s", async (_what, happen) => {
    await seedAtStep(d1.client, "l_1");
    await happen();

    await expect(isLeftAlone()).resolves.toBe(false);
  });

  it("leaves this one alone when its steps went to who it was before", async () => {
    await seedAtStep(d1.client, "l_1");
    const sent = { knownProfileAddress: SAMS_PROFILE, personAddress: SAMS_PROFILE };
    await seedReached("l_2", sent);
    const { id: leadStepId } = await d1.client.leadStep.findFirstOrThrow({
      where: { leadId: "l_2" },
    });
    await d1.client.lead.update({
      where: { id: "l_2" },
      data: { sentChannel: "direct", status: "contacted" },
    });
    await seedMessageTo(d1.client, "l_2", { kind: "step", leadStepId });

    await expect(claim("l_1", {}, ["l_2"])).resolves.toBe(true);
  });

  it("silences this one unless this one has reached them first", async () => {
    await seedAtStep(d1.client, "l_1");
    await seedStepBefore("l_1", { claimedAt: minutesFromNow(-90), ...byEmail });
    await seedReached("l_2", BY_PROFILE);
    const person = personOf("l_2", ROBIN, ["l_1"]);

    await expect(places().stopReachedElsewhere(person, NOW)).resolves.toBe(true);
    await expect(isLeftAlone()).resolves.toBe(false);
  });

  it.each([
    [-50, -40, false],
    [-40, -50, true],
  ])(
    "goes by who was answered first: %i against %i minutes from now",
    async (own, others, isLeft) => {
      await seedAtStep(d1.client, "l_1");
      await seedStepBefore("l_1", {
        ...byEmail,
        ...answered,
        answeredAt: minutesFromNow(own),
        claimedAt: minutesFromNow(-60),
      });
      await seedReached("l_2", {
        ...BY_PROFILE,
        ...answered,
        answeredAt: minutesFromNow(others),
        claimedAt: minutesFromNow(-90),
      });

      await expect(isLeftAlone()).resolves.toBe(isLeft);
    },
  );
});

describe("the leads through which a person may have been reached", () => {
  const typed = { editedEmail: EMAIL };

  async function listed(): Promise<string[]> {
    return (await places().listMaybeReached(OWN, OF_ROBIN)).toSorted();
  }

  it("are those with their details that were approached, or came into a sequence", async () => {
    await seedAtStep(d1.client, "l_1");
    await d1.client.lead.update({ where: { id: "l_1" }, data: { ...typed, status: "contacted" } });
    await seedAtStep(d1.client, "in_sequence");
    await d1.client.lead.update({ where: { id: "in_sequence" }, data: typed });
    await seedReady(d1.client, "untouched", typed);
    await seedReady(d1.client, "contacted", { ...typed, status: "contacted" });
    await seedReady(d1.client, "written_to", typed);
    await seedMessageTo(d1.client, "written_to");
    await seedReady(d1.client, "met", { editedLinkedinUrl: PROFILE, status: "meeting" });
    await seedReady(d1.client, "turned_down", { ...typed, status: "rejected" });
    await seedReady(d1.client, "somebody", { editedEmail: "sam@orbit.example", status: "replied" });

    await expect(listed()).resolves.toEqual([
      "contacted",
      "in_sequence",
      "met",
      "turned_down",
      "written_to",
    ]);
  });

  it("are none of another organization", async () => {
    await seedElsewhere({});
    await d1.client.lead.update({ where: { id: "l_2" }, data: { ...typed, status: "replied" } });
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_2", enteredAt: NOW, leadId: "l_2", stepId: VISIT.id },
    });

    await expect(listed()).resolves.toEqual([]);
  });
});

describe("who is on a step of a campaign", () => {
  it("comes page by page", async () => {
    for (const leadId of ["l_1", "l_2", "l_3", "l_4"]) {
      await seedAtStep(d1.client, leadId);
    }

    await places().stopLeads(["l_2"], NOW);
    const page = { campaignId: "p_1", limit: 2 };

    await expect(places().listOnStep({ ...page, afterId: "" })).resolves.toEqual(["l_1", "l_3"]);
    await expect(places().listOnStep({ ...page, afterId: "l_3" })).resolves.toEqual(["l_4"]);
  });
});
