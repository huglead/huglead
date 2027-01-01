import { LeadStatus, MessageChannel, prisma, repositories, SequenceOutcome } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import type { SequenceStep } from "@huglead/shared/dtos";
import fc from "fast-check";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { recordOutcome } from "../../src/engine/outcomes.js";
import { advance } from "../../src/engine/sequences/advance.js";
import { letIn } from "../../src/engine/sequences/enter.js";
import { runStep } from "../../src/engine/sequences/run-step.js";
import { leadMessageService } from "../../src/services/index.js";
import { addCampaign } from "../helpers/campaign-product.js";
import { seedLead, written } from "../helpers/engine-leads.js";
import type { FakeAct, FakePerson } from "../helpers/fake-linkedin.js";
import { SUBJECT, TEXT } from "../helpers/lead-email.js";
import { seedPaidOrganization } from "../helpers/organization-roster.js";
import { connectAccount } from "../helpers/send-world.js";
import { addStep } from "../helpers/sequence-steps.js";
import {
  deliverEvent,
  openTextWorld,
  ownText,
  replyInChat,
  type TextWorld,
  unlessSequenceSends,
} from "../helpers/sequence-texts.js";
import { closeSequenceWorld, seedCampaign, startSequence } from "../helpers/sequence-world.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const RUNS = 30;
const REPORTED_WITHIN_MS = 4 * time.ONE_MINUTE;
const PEOPLE = 2;

const mailboxes = ["own", "shared"] as const;
const networks = ["linkedin", "x"] as const;

type Mailbox = (typeof mailboxes)[number];
type Network = (typeof networks)[number];

const leadArbitrary = fc.record({
  campaign: fc.constantFrom(0, 0, 0, 1, 1, 1, 2),
  key: fc.constantFrom("company", "linkedin", "linkedin", "reddit", "x"),
  knows: fc.subarray([...networks]),
  mailbox: fc.constantFrom(null, "own", "shared", "shared"),
  person: fc.nat(PEOPLE - 1),
});

type LeadSeed = typeof leadArbitrary extends fc.Arbitrary<infer T> ? T : never;

const eventArbitrary = fc.record({
  lead: fc.nat(5),
  what: fc.oneof(
    { arbitrary: fc.constant("act"), weight: 12 },
    { arbitrary: fc.constantFrom(...mailboxes, ...networks), weight: 5 },
    { arbitrary: fc.constantFrom("answer by email", "answer in chat"), weight: 1 },
    { arbitrary: fc.constantFrom("mark as sent", "write by hand"), weight: 1 },
  ),
});

type StoryEvent = typeof eventArbitrary extends fc.Arbitrary<infer T> ? T : never;
type Story = [LeadSeed[], StoryEvent[]];

const ON_LINKEDIN: LeadSeed = {
  campaign: 0,
  key: "linkedin",
  knows: [],
  mailbox: null,
  person: 0,
};
const ON_X: LeadSeed = { ...ON_LINKEDIN, key: "x", mailbox: "own" };
const FIRST_ACTS: StoryEvent = { lead: 0, what: "act" };
const SECOND_ACTS: StoryEvent = { lead: 1, what: "act" };

const FOUND_ON_X_WITH_THE_PROFILE: Story = [
  [ON_LINKEDIN, { ...ON_X, knows: ["linkedin"] }],
  [FIRST_ACTS, SECOND_ACTS],
];
const MAILBOX_LEARNED_AT_LAST: Story = [
  [ON_LINKEDIN, ON_X],
  [FIRST_ACTS, FIRST_ACTS, FIRST_ACTS, { lead: 0, what: "own" }, SECOND_ACTS],
];
const COLLEAGUE_WITH_THE_MAILBOX: Story = [
  [
    { ...ON_LINKEDIN, mailbox: "shared" },
    { ...ON_LINKEDIN, mailbox: "shared", person: 1 },
  ],
  [FIRST_ACTS, SECOND_ACTS, FIRST_ACTS, SECOND_ACTS],
];
const MARKED_AS_SENT: Story = [
  [ON_X, { ...ON_LINKEDIN, mailbox: "own" }],
  [{ lead: 0, what: "mark as sent" }, SECOND_ACTS],
];
const ANSWERED_THE_SECOND: Story = [
  [ON_LINKEDIN, ON_X],
  [
    FIRST_ACTS,
    SECOND_ACTS,
    { lead: 1, what: "answer by email" },
    { lead: 1, what: "linkedin" },
    FIRST_ACTS,
  ],
];

interface Person extends Record<Mailbox | Network | "reddit", string> {
  onLinkedin: FakePerson;
}

interface CampaignWorld extends TextWorld {
  productId: string;
}

interface KnownLead {
  answeredAt: number | null;
  id: string;
  isByHand: boolean;
  isOver: boolean;
  isStopped: boolean;
  key: string;
  links: Set<string>;
  mailbox: string | null;
  person: Person;
  reachedAt: number | null;
  reachedKnowing: Set<string>;
  world: CampaignWorld;
  wroteTo: Set<string>;
}

function sequenceOf(): SequenceStep[] {
  const visited = addStep([], "visit");
  const emailed = addStep(visited.steps, "email");
  const followed = addStep(emailed.steps, "follow");
  const emailedAgain = addStep(followed.steps, "email");
  const followedBehind = addStep(emailedAgain.steps, "follow", { line: emailed.id });
  const emailedBehind = addStep(followedBehind.steps, "email", { line: emailed.id });

  return [emailed.id, emailedAgain.id, emailedBehind.id].reduce(
    (steps, id, index) =>
      ownText(steps, id, `Shall we talk on day ${String(index + 1)}?`, { subject: SUBJECT }),
    emailedBehind.steps,
  );
}

function addressesOf({ links, mailbox }: KnownLead): string[] {
  return [...links, ...(mailbox === null ? [] : [mailbox])];
}

function sharesAddress(lead: KnownLead, other: KnownLead): boolean {
  const known = new Set([...addressesOf(other), ...other.reachedKnowing]);
  return addressesOf(lead).some((address) => known.has(address));
}

function mayBeTheSame(lead: KnownLead, other: KnownLead): boolean {
  const areBothOnLinkedin = [lead, other].every(({ links, person }) => links.has(person.linkedin));
  return sharesAddress(lead, other) && (lead.person === other.person || !areBothOnLinkedin);
}

function hasAnsweredFirst(lead: KnownLead, other: KnownLead): boolean {
  return (
    lead.answeredAt !== null && (other.answeredAt === null || lead.answeredAt < other.answeredAt)
  );
}

function isFirst(lead: KnownLead, other: KnownLead): boolean {
  const { reachedAt } = other;
  return reachedAt === null || (lead.reachedAt !== null && lead.reachedAt < reachedAt);
}

class PeopleStory {
  public reached = 0;

  private readonly leads: KnownLead[] = [];

  private readonly people: readonly Person[];

  private readonly worlds: readonly CampaignWorld[];

  public constructor(worlds: readonly CampaignWorld[]) {
    this.worlds = worlds;
    const { linkedin } = this.worldAt(0).unipile;
    const shared = `hello-${randomUUID()}@example.com`;
    this.people = Array.from({ length: PEOPLE }, () => {
      const slug = `robin-${randomUUID()}`;
      const own = `${slug}@example.com`;

      return {
        linkedin: `https://linkedin.com/in/${slug}`,
        onLinkedin: linkedin.join(slug, { distance: "FIRST_DEGREE" }),
        own,
        reddit: `https://reddit.com/user/${slug}`,
        shared,
        x: `https://x.com/r${randomUUID().replaceAll("-", "").slice(0, 14)}`,
      };
    });
  }

  public async bring({ campaign, key, knows, mailbox, person: index }: LeadSeed): Promise<void> {
    const person = this.personAt(index);
    const world = this.worldAt(campaign);
    const { campaignId, organizationId } = world.campaign;
    const own = { company: null, linkedin: person.linkedin, reddit: person.reddit, x: person.x };
    const known = new Set([...knows, ...networks.filter((network) => network === key)]);
    const isTaken = this.leads.some(
      (lead) => lead.key === own[key] && lead.world.productId === world.productId,
    );
    const link = isTaken ? null : own[key];
    const personKey = link ?? `company:${randomUUID()}.example`;
    const editedEmail = mailbox === null ? null : person[mailbox];
    const { id } = await seedLead(
      { campaignId, id: world.productId, organizationId },
      {
        lead: {
          editedEmail,
          editedLinkedinUrl:
            known.has("linkedin") && link !== person.linkedin ? person.linkedin : null,
          editedName: "Robin Renner",
          editedXUrl: known.has("x") && link !== person.x ? person.x : null,
          messages: { email: written(TEXT, SUBJECT) },
          personKey,
          status: LeadStatus.new,
        },
        signal: null,
      },
    );
    this.leads.push({
      answeredAt: null,
      id,
      isByHand: false,
      isOver: false,
      isStopped: false,
      key: personKey,
      links: new Set([
        ...[...known].map((network) => person[network]),
        ...(link === null ? [] : [link]),
      ]),
      mailbox: editedEmail,
      person,
      reachedAt: null,
      reachedKnowing: new Set(),
      world,
      wroteTo: new Set(),
    });
  }

  public async take({ lead: index, what }: StoryEvent): Promise<void> {
    const leads = what === "act" ? this.leads.filter(({ isOver }) => !isOver) : this.leads;
    const lead = leads[index % leads.length];

    if (lead === undefined) {
      return;
    }

    vi.setSystemTime(Date.now() + time.ONE_HOUR);

    switch (what) {
      case "act":
        await this.act(lead);
        break;
      case "answer by email":
        await this.answer(lead);
        break;
      case "answer in chat":
        await replyInChat(lead.world, { person: lead.person.onLinkedin });
        break;
      case "mark as sent":
        await this.markAsSent(lead);
        break;
      case "write by hand":
        await this.writeByHand(lead);
        break;
      default:
        await this.learn(lead, what);
        return;
    }

    await this.note();
  }

  public async end(): Promise<void> {
    await prisma.lead.deleteMany({ where: { id: { in: this.leads.map(({ id }) => id) } } });
  }

  private worldAt(index: number): CampaignWorld {
    const world = this.worlds[index];

    if (world === undefined) {
      throw new Error("There is no such campaign");
    }

    return world;
  }

  private personAt(index: number): Person {
    const person = this.people[index];

    if (person === undefined) {
      throw new Error("There is no such person");
    }

    return person;
  }

  private async act(lead: KnownLead): Promise<void> {
    const { id: leadId, world } = lead;
    const { campaignId } = world.campaign;
    const actsBefore = this.actsOn(lead);
    const sequence = await repositories.campaignSequence.findRunning(campaignId);

    if (sequence === null) {
      throw new Error("The sequence doesn't run");
    }

    const { count: entering } = await prisma.lead.updateMany({
      where: { id: leadId, status: LeadStatus.new },
      data: { status: LeadStatus.ready },
    });

    if (entering > 0) {
      await letIn(sequence);
    } else {
      const now = new Date();
      await prisma.leadStep.updateMany({
        where: { answer: null, answerBy: { not: null }, leadId },
        data: { answerBy: now },
      });
      await repositories.leadStep.expireTexts({ before: now, campaignId }, ["email"]);
      await advance(sequence);
    }

    let stepId = await this.stepIdOf(lead);

    while (stepId !== null && !lead.isByHand && this.actsOn(lead) === actsBefore) {
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);
      const now = new Date();
      const { id } = await prisma.leadStep.update({
        where: { leadId_stepId: { leadId, stepId } },
        data: { dueAt: now, handedOutAt: now, waitsUntil: now },
      });
      await runStep(id);
      const next = await this.stepIdOf(lead);
      expect(
        this.actsOn(lead) > actsBefore || next !== stepId,
        `${this.nameOf(lead)} is neither kept waiting nor silently left out`,
      ).toBe(true);
      stepId = next;
    }

    lead.isOver = stepId === null || lead.isByHand;

    if (this.actsOn(lead) > actsBefore) {
      await this.noteReached(lead);
    }
  }

  private async answer({ person, world }: KnownLead): Promise<void> {
    const sent = [person.own, person.shared]
      .flatMap((address) => world.unipile.mailboxes.sentTo(address))
      .findLast(({ accountId }) => accountId === world.mailboxId);

    if (sent !== undefined) {
      await deliverEvent(world, world.unipile.answer(sent, { body_plain: "Sounds good" }));
    }
  }

  private async learn(lead: KnownLead, what: Mailbox | Network): Promise<void> {
    const address = lead.person[what];

    if (what === "linkedin" || what === "x") {
      lead.links.add(address);
    } else {
      lead.mailbox = address;
    }

    await prisma.lead.update({
      where: { id: lead.id },
      data: {
        linkedin: { editedLinkedinUrl: address },
        own: { editedEmail: address },
        shared: { editedEmail: address },
        x: { editedXUrl: address },
      }[what],
    });
  }

  private async markAsSent(lead: KnownLead): Promise<void> {
    await recordOutcome(lead.world.campaign.organizationId, {
      leadId: lead.id,
      outcome: LeadStatus.contacted,
      ...(lead.mailbox === null && { channel: MessageChannel.direct }),
    });
    const texts = await prisma.leadMessage.count({
      where: { leadId: lead.id, leadStepId: { not: null } },
    });
    lead.isByHand ||= texts === 0;
  }

  private async writeByHand(lead: KnownLead): Promise<void> {
    const { id: leadId, mailbox, world } = lead;
    const { mailboxes: sending } = world.unipile;

    if (mailbox === null) {
      return;
    }

    const before = sending.sentTo(mailbox).length;
    await unlessSequenceSends(async () =>
      leadMessageService.sendEmail(
        { ...world.campaign, leadId },
        { address: mailbox, after: null, subject: SUBJECT, text: TEXT },
      ),
    );
    await world.clock.deliverDue();

    if (sending.sentTo(mailbox).length > before) {
      lead.isByHand = true;
      lead.wroteTo.add(mailbox);
    }
  }

  private async stepIdOf({ id }: KnownLead): Promise<string | null> {
    const place = await prisma.sequenceLead.findUnique({ where: { leadId: id } });
    return place?.stepId ?? null;
  }

  private nameOf(lead: KnownLead): string {
    return `Lead ${String(this.leads.indexOf(lead))}`;
  }

  private actsOn({ person, world }: KnownLead): number {
    const { linkedin, mailboxes: sending } = world.unipile;
    const isTheirs = ({ accountId, personId }: FakeAct) =>
      accountId === world.accountId && personId === person.onLinkedin.id;

    return (
      [...linkedin.visits, ...linkedin.follows].filter(isTheirs).length +
      new Set([...sending.sentTo(person.own), ...sending.sentTo(person.shared)]).size
    );
  }

  private othersOf(lead: KnownLead): KnownLead[] {
    return this.leads.filter(
      (other) => other !== lead && other.world.productId === lead.world.productId,
    );
  }

  private async noteReached(lead: KnownLead): Promise<void> {
    const steps = await prisma.leadStep.findMany({ where: { leadId: lead.id } });
    const written = steps
      .flatMap(({ emailAddress }) => emailAddress ?? [])
      .filter((address) => !lead.wroteTo.has(address));

    for (const other of this.othersOf(lead)) {
      const names = `${this.nameOf(lead)}, where ${this.nameOf(other)}`;
      const isRival = other.person === lead.person && sharesAddress(lead, other);

      if (isRival && !hasAnsweredFirst(lead, other)) {
        expect(other.answeredAt, `${names} was answered`).toBeNull();
        expect(other.isByHand, `${names} was approached by hand`).toBe(false);
        expect(isFirst(lead, other), `${names} has reached them first`).toBe(true);
      }

      if (lead.answeredAt === null) {
        expect(
          written.filter((address) => other.wroteTo.has(address)),
          `${names} has written to the mailbox`,
        ).toEqual([]);
      }
    }

    this.reached += 1;
    lead.reachedAt ??= Date.now();
    addressesOf(lead).forEach((address) => lead.reachedKnowing.add(address));
    written.forEach((address) => lead.wroteTo.add(address));
  }

  private async note(): Promise<void> {
    const rows = await prisma.lead.findMany({
      where: { id: { in: this.leads.map(({ id }) => id) } },
      select: { id: true, sequence: { select: { outcome: true, stepId: true } }, status: true },
    });
    const stored = new Map(rows.map((row) => [row.id, row]));
    const answered = this.leads.filter(
      ({ answeredAt, id }) => answeredAt === null && stored.get(id)?.status === LeadStatus.replied,
    );
    answered.forEach((lead) => (lead.answeredAt = Date.now()));

    for (const lead of answered) {
      const goingOn = this.othersOf(lead).filter(
        (other) =>
          other.person === lead.person &&
          other.answeredAt === null &&
          addressesOf(other).some((address) => addressesOf(lead).includes(address)) &&
          (stored.get(other.id)?.sequence?.stepId ?? null) !== null,
      );
      expect(
        goingOn.map((other) => this.nameOf(other)),
        `${this.nameOf(lead)} was answered`,
      ).toEqual([]);
    }

    for (const lead of this.leads) {
      const isStopped = stored.get(lead.id)?.sequence?.outcome === SequenceOutcome.stopped;

      if (isStopped && !lead.isStopped) {
        expect(
          lead.isByHand || this.othersOf(lead).some((other) => this.maySilence(other, lead)),
          `${this.nameOf(lead)} is stopped by another lead of theirs`,
        ).toBe(true);
      }

      lead.isStopped = isStopped;
    }
  }

  private maySilence(other: KnownLead, lead: KnownLead): boolean {
    const hasApproached = other.reachedAt !== null || other.answeredAt !== null || other.isByHand;

    return (
      (hasApproached && mayBeTheSame(lead, other)) ||
      (lead.mailbox !== null && other.wroteTo.has(lead.mailbox))
    );
  }
}

async function openWorlds(): Promise<CampaignWorld[]> {
  const world = await openTextWorld();
  const { campaign, unipile } = world;
  const { campaignId: productId, organizationId } = campaign;
  const { campaignId } = await addCampaign({ id: productId, organizationId });
  const organization = await seedPaidOrganization();
  const member = { ...organization, member: organization.admin };
  const ben = { name: "ben@example.com" };
  const elsewhere = await seedCampaign(organization);
  const worlds = [
    { ...world, productId },
    { ...world, campaign: { ...campaign, campaignId }, productId },
    {
      ...world,
      accountId: await connectAccount(unipile, member, "linkedin"),
      campaign: elsewhere,
      mailboxId: await connectAccount(unipile, member, "email", ben),
      organization,
      productId: elsewhere.campaignId,
    },
  ];

  for (const each of worlds) {
    await startSequence(each, sequenceOf());
  }

  return worlds;
}

async function expectOneLeadPerPerson(): Promise<void> {
  const worlds = await openWorlds();
  let reached = 0;

  await fc.assert(
    fc.asyncProperty(
      fc.array(leadArbitrary, { maxLength: 6, minLength: 2, size: "max" }),
      fc.array(eventArbitrary, { maxLength: 24, minLength: 6, size: "max" }),
      async (leads, events) => {
        const story = new PeopleStory(worlds);

        for (const lead of leads) {
          await story.bring(lead);
        }

        for (const event of events) {
          await story.take(event);
        }

        reached += story.reached;
        await story.end();
      },
    ),
    {
      examples: [
        FOUND_ON_X_WITH_THE_PROFILE,
        MAILBOX_LEARNED_AT_LAST,
        COLLEAGUE_WITH_THE_MAILBOX,
        MARKED_AS_SENT,
        ANSWERED_THE_SECOND,
      ],
      numRuns: RUNS,
      plugins: [fc.interruptAfterTimeLimit(REPORTED_WITHIN_MS, { failOnInterrupt: true })],
    },
  );

  expect(reached).toBeGreaterThan(RUNS);
}

afterEach(async () => {
  await closeSequenceWorld();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the people behind the leads of an organization (integration)", () => {
  it(
    "are each reached through one lead alone, and never kept from it by somebody else",
    { retry: 0, timeout: REPORTED_WITHIN_MS + time.ONE_MINUTE },
    expectOneLeadPerPerson,
  );
});
