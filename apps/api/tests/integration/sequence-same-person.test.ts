import { LeadStatus, type Prisma, prisma } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordOutcome } from "../../src/engine/outcomes.js";
import { leadMessageService } from "../../src/services/index.js";
import { seenMessage } from "../helpers/lead-linkedin.js";
import {
  letInForLater,
  passDays,
  viewerOf,
  withDayToAnswer,
} from "../helpers/sequence-incoming.js";
import { addStep, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  emailsTo,
  openTextWorld,
  replyByEmail,
  replyInChat,
  runSteps,
  stepMessagesOf,
  type TextLead,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import {
  actsOn,
  bringLead,
  closeSequenceWorld,
  placeOf,
  startSequence,
} from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const SIX_HOURS = 6 * time.ONE_HOUR;
const VISIT_AND_EMAILS = (["email", "email"] as const).reduce(
  (steps, type) => addStep(steps, type, { wait: waitOf(1) }).steps,
  stepsRightAway("visit"),
);

let world: TextWorld;

async function bringAsContact({ address, email, person }: TextLead): Promise<TextLead> {
  const { lead } = await bringLead(world);
  const { id: contactPersonId } = await prisma.person.create({
    data: { email, linkedinUrl: address, profileUrl: address },
  });
  await prisma.lead.update({
    where: { id: lead.id },
    data: { contactPersonId, personKey: `company:${lead.id}.example` },
  });

  return { address, email, lead, person };
}

async function change({ lead }: TextLead, data: Prisma.LeadUpdateInput): Promise<void> {
  await prisma.lead.update({ where: { id: lead.id }, data });
}

async function bringOnX({ address, email, person }: TextLead): Promise<TextLead> {
  const { lead } = await bringLead(world);
  const onX = { address, email, lead, person };
  await change(onX, { editedEmail: email, personKey: `https://x.com/${person.slug}` });

  return onX;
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

describe("one person behind two leads (integration)", () => {
  it("gets the sequence of one of them alone", async () => {
    const to = await bringTextLead(world);
    const contact = await bringAsContact(to);
    const somebody = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("visit", "email", "followup"));

    expect(actsOn(world, to.person)).toEqual(["visit"]);
    expect(emailsTo(world, to)).toHaveLength(1);
    const places = [await placeOf(to), await placeOf(contact)];
    expect(places.map((place) => place?.outcome).toSorted()).toEqual([null, "stopped"]);
    await expect(placeOf(somebody)).resolves.toMatchObject({ outcome: null });

    await passDays(world, 3);
    expect(emailsTo(world, to)).toHaveLength(2);
    expect(emailsTo(world, somebody)).toHaveLength(2);
  });

  it.each([
    { acts: ["visit"], daysAlone: 0, early: "both addresses", late: "the mailbox alone" },
    { acts: [], daysAlone: 1.5, early: "the mailbox alone", late: "both addresses" },
  ])(
    "hears from the lead with $early alone, though one with $late comes next",
    async ({ acts, daysAlone, early }) => {
      const known = await bringTextLead(world);
      const onX = await bringOnX(known);
      const [first, next] = early === "both addresses" ? [known, onX] : [onX, known];
      await prisma.lead.update({ where: { id: next.lead.id }, data: { status: "new" } });
      await runSteps(world, VISIT_AND_EMAILS);
      await passDays(world, daysAlone, SIX_HOURS);
      await letInForLater(first);
      await prisma.lead.update({ where: { id: next.lead.id }, data: { status: "ready" } });
      await passDays(world, 3, SIX_HOURS);

      await expect(placeOf(next)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
      await passDays(world, 6, SIX_HOURS);
      expect(actsOn(world, known.person)).toEqual(acts);
      expect(emailsTo(world, known)).toHaveLength(2);
      await expect(stepMessagesOf(first)).resolves.toHaveLength(2);
    },
  );

  it.each([
    [
      "answered a visit",
      async (to: TextLead) => {
        await runSteps(world, VISIT_AND_EMAILS);
        await replyInChat(world, to);
      },
    ],
    [
      "were written to by hand on LinkedIn",
      async (to: TextLead) => {
        await leadMessageService.sendMessage(viewerOf(world, to), seenMessage(to));
        await startSequence(world, VISIT_AND_EMAILS);
      },
    ],
    [
      "were written to somewhere else",
      async ({ lead: { id: leadId, organizationId } }: TextLead) => {
        await recordOutcome(organizationId, { leadId, outcome: LeadStatus.contacted });
        await startSequence(world, VISIT_AND_EMAILS);
      },
    ],
    [
      "were visited, when nobody knew their mailbox yet",
      async (to: TextLead) => {
        await change(to, { editedEmail: null });
        await runSteps(world, VISIT_AND_EMAILS);
        await passDays(world, 3, SIX_HOURS);
        await expect(placeOf(to)).resolves.toMatchObject({ stepId: null });
        await change(to, { editedEmail: to.email });
      },
    ],
  ])("gets no email through a lead that comes after they %s", async (_what, approach) => {
    const to = await bringTextLead(world);
    await approach(to);
    const onX = await bringOnX(to);
    const somebody = await bringTextLead(world);
    await passDays(world, 3);

    await expect(placeOf(onX)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
    expect(emailsTo(world, to)).toEqual([]);
    expect(emailsTo(world, somebody)).not.toEqual([]);
  });

  it.each([
    ["visit", async (to: TextLead) => expect(actsOn(world, to.person)).toEqual(["visit"])],
    ["answer", async (to: TextLead) => replyInChat(world, to)],
  ])(
    "gets no email after the %s on LinkedIn through a lead on X with that profile",
    async (what, happen) => {
      const to = await bringTextLead(world);
      await change(to, { editedEmail: null });
      const onX = await bringOnX(to);
      await change(onX, { editedLinkedinUrl: to.address, status: LeadStatus.new });
      await runSteps(world, VISIT_AND_EMAILS);
      await change(onX, { status: LeadStatus.ready });
      await letInForLater(onX);
      await happen(to);

      await expect(placeOf(onX)).resolves.toMatchObject({
        outcome: what === "answer" ? "stopped" : null,
      });
      await passDays(world, 9, SIX_HOURS);
      await expect(placeOf(onX)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
      expect(emailsTo(world, to)).toEqual([]);
    },
  );

  it.each([
    { known: {}, one: "a colleague", visits: 2 },
    {
      known: { slug: "ACoAAB_odalys" },
      one: "a lead known by the link LinkedIn gives them",
      visits: 1,
    },
  ])("gets $visits visit(s) with $one who has the same mailbox", async ({ known, visits }) => {
    const leads = [await bringTextLead(world, known), await bringTextLead(world)];
    const email = "hello@orbit.example";

    for (const lead of leads) {
      await change(lead, { editedEmail: email });
    }

    await runSteps(world, VISIT_AND_EMAILS);
    expect(leads.flatMap(({ person }) => actsOn(world, person))).toHaveLength(visits);
    await passDays(world, 9, SIX_HOURS);

    const places = await Promise.all(leads.map(placeOf));
    expect(places.map((place) => place?.outcome).toSorted()).toEqual(["quiet", "stopped"]);
    expect(world.unipile.mailboxes.sentTo(email)).toHaveLength(2);
  });

  it.each([
    ["by email", async (to: TextLead) => replyByEmail(world, to)],
    ["on LinkedIn", async (to: TextLead) => replyInChat(world, to)],
  ])("ends it for both with an answer to one %s", async (_where, reply) => {
    const to = await bringTextLead(world);
    await runSteps(world, withDayToAnswer("email", "email"));
    const [contact, somebody] = [await bringAsContact(to), await bringTextLead(world)];
    await letInForLater(contact);
    await letInForLater(somebody);
    await expect(placeOf(contact)).resolves.toMatchObject({ outcome: null });
    await reply(to);

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied", stepId: null });
    await expect(placeOf(contact)).resolves.toMatchObject({ outcome: "stopped", stepId: null });
    await expect(placeOf(somebody)).resolves.toMatchObject({ outcome: null });
    await passDays(world, 6, SIX_HOURS);
    expect(emailsTo(world, to)).toHaveLength(1);
  });

  it("stays in it when only the author of the other lead's post is theirs", async () => {
    const to = await bringTextLead(world);
    await runSteps(world, addStep(stepsRightAway("email"), "visit", { wait: waitOf(1) }).steps);
    const other = await bringTextLead(world);
    await letInForLater(other);
    const { id: personId } = await prisma.person.create({
      data: { email: to.email, linkedinUrl: to.address, profileUrl: to.address },
    });
    await prisma.lead.update({
      where: { id: other.lead.id },
      data: { editedLinkedinUrl: other.address, personId },
    });
    await replyByEmail(world, to);

    await expect(placeOf(to)).resolves.toMatchObject({ outcome: "replied" });
    await expect(placeOf(other)).resolves.toMatchObject({ outcome: null });
  });
}, 60_000);
