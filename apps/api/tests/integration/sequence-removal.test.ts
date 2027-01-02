import { prisma, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep, SequenceStepType } from "@huglead/shared/dtos";
import { updateStep } from "@huglead/shared/sequence";
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findStoredPerson } from "../../src/engine/person-lookup.js";
import { removeStoredPerson } from "../../src/engine/person-removal.js";
import { profileHash, removePerson } from "../../src/engine/person.js";
import { forgetInSequences } from "../../src/engine/sequences/forget-person.js";
import { addStep, stepsRightAway, waitOf } from "../helpers/sequence-steps.js";
import {
  bringTextLead,
  openTextWorld,
  replyByEmail,
  runSteps,
  type TextLead,
  textsTo,
  type TextWorld,
} from "../helpers/sequence-texts.js";
import { actsOn, closeSequenceWorld, placeOf, startSequence } from "../helpers/sequence-world.js";
import { saying } from "../helpers/step-writer.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { leadStep } = repositories;

const ROBIN = "Robin Vale";

let world: TextWorld;

async function typeRobinOn(
  { lead }: TextLead,
  change: Parameters<TextWorld["unipile"]["linkedin"]["join"]>[1] = {},
): Promise<TextLead> {
  const person = world.unipile.linkedin.join(`robin-${randomUUID()}`, {
    distance: "FIRST_DEGREE",
    ...change,
  });
  const postId = `activity:${String(randomInt(1, 2 ** 47))}`;
  world.unipile.posts.publish(postId, { authorId: person.id });
  const address = `https://linkedin.com/in/${person.slug}`;
  const email = `${person.slug}@orbit.example`;
  await prisma.lead.update({
    data: { editedEmail: email, editedLinkedinUrl: address, editedName: ROBIN },
    where: { id: lead.id },
  });

  return { address, email, lead, person };
}

async function typeBack({ address, email, lead }: TextLead): Promise<void> {
  await prisma.lead.update({
    data: { editedEmail: email, editedLinkedinUrl: address, editedName: "Odalys Renner" },
    where: { id: lead.id },
  });
}

async function forget({ address, email }: TextLead): Promise<void> {
  await forgetInSequences({ emails: [email], links: [address], memberIds: [] });
}

function withDayToAnswer(steps: readonly SequenceStep[]): SequenceStep[] {
  return steps.reduce<SequenceStep[]>(
    (all, step) => ("within" in step ? updateStep(all, step.id, { within: 1 }) : all),
    [...steps],
  );
}

async function passDays(days: number): Promise<void> {
  await world.clock.pass(days * time.ONE_DAY, 6 * time.ONE_HOUR);
}

async function storedBySequences(): Promise<string> {
  const { campaignId, organizationId } = world.campaign;
  const ofSequence = { where: { campaignId } };
  const rows = await Promise.all([
    prisma.campaignSequence.findMany(ofSequence),
    prisma.lead.findMany({
      select: { sentChannel: true, sentText: true },
      where: { organizationId },
    }),
    prisma.leadMessage.findMany({ where: { channel: "reply", organizationId } }),
    prisma.leadStep.findMany(ofSequence),
    prisma.sequenceChange.findMany(ofSequence),
    prisma.sequenceLead.findMany(ofSequence),
  ]);

  return JSON.stringify(rows);
}

async function everythingOf({ lead: { id: leadId } }: TextLead) {
  return prisma.lead.findUniqueOrThrow({
    include: { conversation: true, connections: true, sequence: true, sequenceSteps: true },
    where: { id: leadId },
  });
}

beforeEach(async () => {
  world = await openTextWorld();
});

afterEach(async () => {
  await closeSequenceWorld();
  await prisma.removedPerson.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("removing a person whom a sequence wrote to on the lead of somebody else (integration)", () => {
  it("deletes what the sequence knows about them", async () => {
    const sam = await bringTextLead(world);
    const robin = await typeRobinOn(sam);
    const steps = stepsRightAway("connect", "like", "comment", "message", "email");
    await runSteps(world, withDayToAnswer(steps));
    await passDays(1.2);
    await replyByEmail(world, robin);
    await typeBack(sam);
    const texts = textsTo(world, robin);
    expect(texts.map(({ type }) => type)).toEqual(["comment", "message", "email"]);
    const known = [
      robin.email,
      robin.person.slug,
      robin.person.id,
      "Robin",
      '"replied"',
      ...world.unipile.posts.likes.map(({ postId }) => postId),
      ...texts.map(({ text }) => JSON.stringify(text).slice(1, -1)),
    ];
    const before = await storedBySequences();
    expect(known.filter((word) => !before.includes(word))).toEqual([]);

    await removePerson(robin.address);
    await forgetInSequences({ emails: [robin.email], links: [], memberIds: [] });

    const after = await storedBySequences();
    expect(known.filter((word) => after.includes(word))).toEqual([]);
    await expect(prisma.lead.count({ where: { id: sam.lead.id } })).resolves.toBe(1);
  });

  it("clears a typed email address from the steps, too, without a link that leads to them", async () => {
    const sam = await bringTextLead(world);
    const robin = await typeRobinOn(sam);
    await runSteps(world, stepsRightAway("email"));
    await replyByEmail(world, robin);
    await typeBack(sam);
    const ofLead = { where: { leadId: sam.lead.id } };
    await expect(prisma.leadStep.findMany(ofLead)).resolves.toMatchObject([
      { answer: "replied", emailAddress: robin.email },
    ]);

    const typed = { emails: [robin.email], links: [`https://linkedin.com/in/${randomUUID()}`] };
    await removeStoredPerson(await findStoredPerson(typed, ""));

    await expect(prisma.leadStep.findMany(ofLead)).resolves.toMatchObject([
      { answer: null, answeredAt: null, emailAddress: null, state: "done", words: null },
    ]);
    await expect(storedBySequences()).resolves.not.toContain(robin.email);
    await expect(prisma.lead.count({ where: { id: sam.lead.id } })).resolves.toBe(1);
  });

  it("leaves the leads of everybody else as they are, and goes on for them", async () => {
    const robin = await typeRobinOn(await bringTextLead(world));
    const other = await bringTextLead(world);
    const { steps } = addStep(stepsRightAway("comment"), "email", { wait: waitOf(1) });
    await runSteps(world, steps);
    const before = await everythingOf(other);
    expect(before).toMatchObject({ sentChannel: "reply", sequenceSteps: [{}, {}] });

    await forget(robin);

    await expect(everythingOf(other)).resolves.toEqual(before);
    await passDays(2);
    expect(textsTo(world, other).map(({ type }) => type)).toEqual(["comment", "email"]);
  });

  it("sends nothing that was planned for them", async () => {
    const robin = await typeRobinOn(await bringTextLead(world));
    const { steps } = addStep(stepsRightAway("visit"), "email", { wait: waitOf(1) });
    await runSteps(world, steps);
    expect(actsOn(world, robin.person)).toEqual(["visit"]);

    await forgetInSequences({ emails: [robin.email], links: [], memberIds: [] });
    await passDays(3);

    expect(textsTo(world, robin)).toEqual([]);
    await expect(placeOf(robin)).resolves.toEqual({
      endLine: null,
      outcome: "stopped",
      stepId: null,
    });
  });

  it("keeps no words that were being written for them, and sends none", async () => {
    const robin = await typeRobinOn(await bringTextLead(world));
    world.writer.replyNext(async (input) => {
      await forget(robin);
      return saying({ text: "Hi Robin, about your invoices." })(input);
    });

    await runSteps(world, stepsRightAway("email"));
    await passDays(1);

    expect(world.writer.calls).toHaveLength(1);
    expect(textsTo(world, robin)).toEqual([]);
    await expect(storedBySequences()).resolves.not.toContain("Robin");
  });
});

function stepsOf(type: SequenceStepType): SequenceStep[] {
  return type === "message" ? stepsRightAway("connect", type) : stepsRightAway(type);
}

describe("removing a person at the moment that a step for them is claimed (integration)", () => {
  const types = [
    "visit",
    "follow",
    "like",
    "connect",
    "message",
    "comment",
    "email",
  ] as const satisfies readonly SequenceStepType[];
  const removals = [
    { remove: async ({ address }: TextLead) => removePerson(address), what: "with their lead" },
    { remove: forget, what: "from the lead of somebody else" },
  ];

  it.each(removals.flatMap((removal) => types.map((type) => ({ type, ...removal }))))(
    "sends no $type, $what",
    async ({ remove, type }) => {
      const sam = await bringTextLead(world);
      const robin = await typeRobinOn(sam, {
        distance: type === "connect" ? "SECOND_DEGREE" : "FIRST_DEGREE",
      });
      await startSequence(world, stepsOf(type));
      const claim = leadStep.claim.bind(leadStep);
      const claimed: boolean[] = [];
      vi.spyOn(leadStep, "claim").mockImplementation(async (step) => {
        claimed.push(await claim(step));
        await remove(robin);
        return claimed.at(-1) ?? false;
      });

      await world.clock.deliverDue();
      await world.clock.pass(time.ONE_HOUR);

      expect(claimed).toEqual([true]);
      expect(actsOn(world, robin.person)).toEqual([]);
      expect(textsTo(world, robin)).toEqual([]);
    },
  );
});

describe("a lead that got the link of a removed person (integration)", () => {
  it("is deleted before a sequence gets to them", async () => {
    const robin = await typeRobinOn(await bringTextLead(world));
    await repositories.removedPerson.add(profileHash(robin.address));

    await runSteps(world, stepsRightAway("visit", "email"));

    expect(actsOn(world, robin.person)).toEqual([]);
    expect(textsTo(world, robin)).toEqual([]);
    await expect(prisma.lead.count({ where: { id: robin.lead.id } })).resolves.toBe(0);
  });
});
