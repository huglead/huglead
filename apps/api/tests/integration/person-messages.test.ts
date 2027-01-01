import type { Prisma } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { seedTemplates, written } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import type { FakeEmail } from "../helpers/fake-mailboxes.js";
import type { FakeUnipile, UnipileEvent } from "../helpers/fake-unipile.js";
import {
  answerSeen,
  leadMessageClient,
  leadState,
  lookAfter,
  seedReadyLead,
  seenEmail,
  storedMessage,
} from "../helpers/lead-email.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sendingClient, setUpSending } from "../helpers/sending.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";
import { everyStoredWord } from "../helpers/stored-words.js";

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
const { prisma, repositories } = await import("@huglead/db");
const { finishRemovals } = await import("../../src/engine/cleanup.js");
const { findStoredPerson } = await import("../../src/engine/person-lookup.js");
const { removeStoredPerson } = await import("../../src/engine/person-removal.js");
const { removePerson } = await import("../../src/engine/person.js");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const client = leadMessageClient(web);

const NOW = new Date("2026-12-28T12:00:00.000Z");
const SUBJECT = "Your question";
const NOTHING = {
  connections: 0,
  leads: 0,
  mentions: 0,
  messages: 0,
  people: 0,
  signals: 0,
  texts: 0,
  typedEmails: 0,
};

interface Person {
  email: string;
  link: string;
  memberId: string;
  text: string;
}

type Lead = Awaited<ReturnType<typeof seedReadyLead>>;
type LeadData = NonNullable<Parameters<typeof seedReadyLead>[1]["lead"]>;
type MessageData = Partial<Prisma.LeadMessageUncheckedCreateInput>;

let accountId: string;
let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;
let robin: Person;
let sam: Person;

function invent(name: string): Person {
  const id = randomUUID();

  return {
    email: `${name}-${id}@orbit.example`,
    link: `https://linkedin.com/in/${name}-${id}`,
    memberId: `ACoAA${id}`,
    text: `Hi ${name}, about ${id}`,
  };
}

function memberLinkOf({ memberId }: Person): string {
  return `https://linkedin.com/in/${memberId}`;
}

function draftsTo({ text }: Person, channel: "direct" | "email" = "email") {
  return { [channel]: written(text, channel === "email" ? SUBJECT : null) };
}

async function seedLeadTo(
  person: Person,
  messages: LeadData["messages"] = draftsTo(person),
): Promise<Lead> {
  return seedReadyLead(organization, {
    lead: {
      editedEmail: person.email,
      editedLinkedinUrl: person.link,
      messages,
      personKey: `https://forum.example/members/${randomUUID()}`,
    },
    signal: null,
  });
}

async function handOver({ id, organizationId }: Lead, { email, link }: Person): Promise<void> {
  const contact = { company: null, location: null, name: null, position: null, xUrl: null };
  const { status } = await web(
    member,
    "PATCH",
    `/organizations/${organizationId}/leads/${id}/contact`,
    { ...contact, email, linkedinUrl: link },
  );
  expect(status).toBe(httpStatus.OK);
}

async function writeDraft({ id }: Lead, person: Person): Promise<void> {
  await prisma.lead.update({ data: { messages: draftsTo(person) }, where: { id } });
}

async function sendTo(lead: Lead, { email, text }: Person) {
  const stored = await repositories.leadMessage.findFirstTo({ channel: "email", leadId: lead.id });
  return client.send(
    member,
    lead,
    seenEmail(stored?.pressId ?? null, { address: email, subject: SUBJECT, text }),
  );
}

function lastSent(): FakeEmail {
  const email = unipile.mailboxes.sent.at(-1);

  if (email === undefined) {
    throw new Error("Nothing was sent");
  }

  return email;
}

async function hear(happen: () => UnipileEvent): Promise<void> {
  vi.setSystemTime(Date.now() + time.ONE_MINUTE);
  await accounts.receive({ event: happen() });
}

async function answer(lead: Lead, text: string): Promise<void> {
  vi.setSystemTime(Date.now() + time.ONE_MINUTE);
  const { messages } = await client.thread(member, lead);
  await client.answer(member, lead, answerSeen(messages, text));
}

async function textsOf(lead: Lead): Promise<string[]> {
  return (await client.thread(member, lead)).messages.map(({ text }) => text);
}

async function loseTo(lead: Lead, person: Person): Promise<() => void> {
  unipile.mailboxes.loseNextAnswer(async () => Promise.reject(new TypeError("fetch failed")));
  await sendTo(lead, person);
  const kept = unipile.mailboxes.sent.splice(-1);
  await lookAfter(lead.id, 15);
  vi.setSystemTime(Date.now() + time.ONE_MINUTE);

  return () => void unipile.mailboxes.sent.push(...kept);
}

async function look(links = [robin.link], emails = [robin.email]) {
  return findStoredPerson({ emails, links }, "");
}

async function remove(links?: string[], emails?: string[]) {
  const person = await look(links, emails);
  const deleted = await removeStoredPerson(person);
  expect(deleted).toEqual(person.records);

  return deleted;
}

async function expectForgotten(...words: string[]): Promise<void> {
  const stored = await everyStoredWord();
  expect(words.filter((word) => stored.includes(word))).toEqual([]);
}

async function seedMessage(lead: Lead, data: MessageData): Promise<void> {
  await prisma.leadMessage.create({
    data: {
      channel: "email",
      direction: "outgoing",
      kind: "answer",
      leadId: lead.id,
      occurredAt: NOW,
      organizationId: lead.organizationId,
      pressId: randomUUID(),
      sendTo: sam.email,
      state: "sent",
      text: sam.text,
      ...data,
    },
  });
}

async function seedConnection(
  { id: leadId, organizationId }: Lead,
  address: string,
  personId: string,
): Promise<void> {
  const sendingAccount = await prisma.sendingAccount.create({
    data: {
      attemptedAt: NOW,
      kind: "linkedin",
      organizationId,
      state: randomUUID(),
      userId: member.id,
    },
  });
  await prisma.leadConnection.create({
    data: {
      address,
      leadId,
      organizationId,
      personId,
      readAt: NOW,
      sendingAccountId: sendingAccount.id,
    },
  });
}

async function seedQuery(): Promise<string> {
  const { id } = await prisma.signalQuery.create({
    data: {
      fingerprint: randomUUID(),
      intervalMinutes: 60,
      kind: "engaging",
      nextRunAt: NOW,
      source: "linkedin",
      spec: { phrase: "invented", type: "phrase" },
    },
  });

  return id;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  serveDurableObjects();
  sentJobs.length = 0;
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
  [robin, sam] = [invent("robin"), invent("sam")];
});

afterEach(async () => {
  await settleBackgroundWork();
  await removeSeededOrganizations();
  await prisma.person.deleteMany();
  await prisma.removedPerson.deleteMany();
  await prisma.signal.deleteMany();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("removing a person who was written to by email (integration)", () => {
  beforeEach(async () => {
    await accounts.connect(unipile, member, organization, "email");
  });

  it("deletes the conversation from a lead that has a new contact", async () => {
    const lead = await seedLeadTo(robin);
    await sendTo(lead, robin);
    await hear(() => unipile.answer(lastSent(), { body_plain: `Yes ${robin.text}` }));
    await answer(lead, `Great ${robin.text}`);
    await expect(textsOf(lead)).resolves.toHaveLength(3);
    await handOver(lead, sam);

    await expect(remove()).resolves.toEqual({ ...NOTHING, messages: 3, texts: 1 });

    await expectForgotten(robin.email, robin.text);
    await expect(prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).resolves.toMatchObject({
      approachedAt: expect.any(Date),
      editedEmail: sam.email,
      messages: {},
      sentChannel: null,
      sentText: null,
      status: "replied",
    });
    await expect(
      prisma.leadEvent.findMany({ orderBy: { createdAt: "asc" }, where: { leadId: lead.id } }),
    ).resolves.toMatchObject([{ type: "ready" }, { type: "contacted" }, { type: "replied" }]);

    await expect(remove()).resolves.toEqual(NOTHING);
    await expect(textsOf(lead)).resolves.toEqual([]);
  });

  it("leaves a lead whose new contact gets the own template once it is ready again", async () => {
    const text = "Hi, do you want to see it?";
    const [toRobin, toSam] = [
      { ...robin, text },
      { ...sam, text },
    ];
    const lead = await seedLeadTo(robin);
    const { campaignId, id, organizationId, productId } = lead;
    await seedTemplates({ campaignId, id: productId, organizationId });
    await repositories.messageTemplate.saveFixedText(campaignId, {
      fixedSubject: SUBJECT,
      fixedText: text,
    });
    await prisma.campaign.update({
      data: { messageMode: "template" },
      where: { id: campaignId },
    });
    await expect(sendTo(lead, toRobin)).resolves.toMatchObject({ message: { state: "sent" } });
    await handOver(lead, sam);
    await expect(remove()).resolves.toEqual({ ...NOTHING, messages: 1, texts: 1 });
    await expect(sendTo(lead, toSam)).resolves.toMatchObject({ status: httpStatus.CONFLICT });

    const path = `/organizations/${organizationId}/leads/${id}/status`;
    await expect(web(member, "PUT", path, { status: "ready" })).resolves.toMatchObject({
      status: httpStatus.OK,
    });

    await expect(sendTo(lead, toSam)).resolves.toMatchObject({
      message: { sendTo: sam.email, state: "sent", text },
    });
  });

  it.each<[string, (lead: Lead, person: Person) => Promise<unknown>]>([
    ["was lost", loseTo],
    [
      "came back",
      async (lead, person) => {
        await sendTo(lead, person);
        await hear(() => unipile.bounce(lastSent()));
      },
    ],
  ])(
    "shows both addresses of a person whose first email %s before it was corrected",
    async (_how, fail) => {
      const old = { ...robin, email: `old-${robin.email}`, text: `Old ${robin.text}` };
      const lead = await seedLeadTo(old);
      await fail(lead, old);
      await handOver(lead, robin);
      await writeDraft(lead, robin);
      await sendTo(lead, robin);
      await handOver(lead, sam);
      await expect(storedMessage(lead.id)).resolves.toMatchObject({ sendTo: robin.email });

      await expect(look([robin.link], [robin.email])).resolves.toMatchObject({
        beside: expect.arrayContaining([old.email]),
      });
      await expect(look([robin.link], [old.email])).resolves.toMatchObject({
        beside: expect.arrayContaining([robin.email]),
      });
      await expect(remove([robin.link], [robin.email, old.email])).resolves.toMatchObject({
        messages: 1,
      });

      await expectForgotten(robin.email, robin.text);
    },
  );

  it("deletes only the answer of a colleague in somebody else's thread", async () => {
    const lead = await seedLeadTo(sam);
    await sendTo(lead, sam);
    const from = [{ email: robin.email.toUpperCase() }];
    await hear(() => unipile.answer(lastSent(), { body_plain: robin.text, from }));
    await hear(() => unipile.answer(lastSent(), { body_plain: "I can help too" }));
    await expect(textsOf(lead)).resolves.toEqual([sam.text, robin.text, "I can help too"]);
    const before = await leadState(lead.id);

    await expect(remove()).resolves.toEqual({ ...NOTHING, messages: 1 });

    await expectForgotten(robin.email, robin.email.toUpperCase(), robin.text);
    await expect(textsOf(lead)).resolves.toEqual([sam.text, "I can help too"]);
    await expect(leadState(lead.id)).resolves.toEqual(before);
  });

  it("takes an unclear email to them out of the one that replaced it", async () => {
    const lead = await seedLeadTo(robin);
    await loseTo(lead, robin);
    await handOver(lead, sam);
    await writeDraft(lead, sam);
    await sendTo(lead, sam);
    const before = await storedMessage(lead.id);
    expect(before).toMatchObject({
      lostPresses: [{ sendTo: robin.email }],
      sendTo: sam.email,
    });

    await expect(remove()).resolves.toEqual({ ...NOTHING, mentions: 1 });

    await expectForgotten(robin.email, robin.text);
    await expect(storedMessage(lead.id)).resolves.toEqual({
      ...before,
      lostPresses: [],
      updatedAt: expect.any(Date),
    });
  });

  it("brings back an unclear email to somebody else, who never gets it twice", async () => {
    const lead = await seedLeadTo(sam);
    const showUp = await loseTo(lead, sam);
    await handOver(lead, robin);
    await writeDraft(lead, robin);
    await sendTo(lead, robin);
    await handOver(lead, sam);

    await expect(remove()).resolves.toMatchObject({ messages: 1 });
    await writeDraft(lead, sam);

    await expectForgotten(robin.email, robin.text);
    const unclear = { canCheck: true, sendTo: sam.email, state: "unchecked", text: sam.text };
    await expect(client.conversation(member, lead)).resolves.toMatchObject({ message: unclear });
    await expect(sendTo(lead, sam)).resolves.toMatchObject({ message: unclear });
    expect(unipile.mailboxes.sentTo(sam.email)).toEqual([]);

    showUp();
    await expect(client.check(member, lead)).resolves.toMatchObject({
      message: { sendTo: sam.email, state: "sent", text: sam.text },
    });
    await sendTo(lead, sam);
    expect(unipile.mailboxes.sentTo(sam.email)).toHaveLength(1);
  });

  it("keeps somebody else's answer that asks for replies at their address, without it", async () => {
    const lead = await seedLeadTo(sam);
    await sendTo(lead, sam);
    await hear(() =>
      unipile.answer(lastSent(), { body_plain: "Sure", reply_to: [{ email: robin.email }] }),
    );

    await expect(remove()).resolves.toEqual({ ...NOTHING, mentions: 1 });

    await expectForgotten(robin.email);
    await answer(lead, "Great");
    await expect(textsOf(lead)).resolves.toEqual([sam.text, "Sure", "Great"]);
    expect(unipile.mailboxes.sentTo(sam.email)).toHaveLength(2);
  });

  it("keeps the mail that the person sent and got as a customer", async () => {
    const lead = await seedLeadTo(sam);
    await sendTo(lead, sam);
    await hear(() => unipile.answer(lastSent(), { body_plain: "Sure" }));
    await prisma.leadMessage.updateMany({
      data: { sentFrom: robin.email },
      where: { direction: "outgoing", leadId: lead.id },
    });
    const before = await prisma.leadMessage.findMany({ where: { leadId: lead.id } });
    expect(before).toHaveLength(2);

    await expect(remove()).resolves.toEqual(NOTHING);

    await expect(prisma.leadMessage.findMany({ where: { leadId: lead.id } })).resolves.toEqual(
      before,
    );
  });

  it("keeps the subject for a colleague who is answered once the email to them is gone", async () => {
    const lead = await seedLeadTo(robin);
    await sendTo(lead, robin);
    const from = [{ email: sam.email }];
    await hear(() => unipile.answer(lastSent(), { body_plain: "I can help", from }));
    await handOver(lead, sam);
    await remove();

    await answer(lead, "Great");

    expect(lastSent()).toMatchObject({ subject: `Re: ${SUBJECT}`, to: [{ email: sam.email }] });
  });

  it("keeps a colleague's answer that waits while the email it answers is deleted", async () => {
    const lead = await seedLeadTo(robin);
    await sendTo(lead, robin);
    await handOver(lead, sam);
    await accounts.runJobs();

    for (const [{ email }, body_plain] of [
      [sam, "I can help"],
      [robin, robin.text],
    ] as const) {
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);
      await accounts.deliver(unipile.answer(lastSent(), { body_plain, from: [{ email }] }));
    }

    const jobs = sentJobs.splice(0).filter(({ type }) => type === "message.received");
    expect(jobs).toHaveLength(2);
    await expect(remove()).resolves.toEqual({ ...NOTHING, messages: 1, texts: 1 });

    await deliverJobs(jobs.map((job) => ({ ...job, answered: undefined })));
    await expect(textsOf(lead)).resolves.toEqual([]);

    await deliverJobs(jobs);
    await deliverJobs(jobs);

    await expect(textsOf(lead)).resolves.toEqual(["I can help"]);
    await expect(leadState(lead.id)).resolves.toEqual({
      sentChannel: null,
      sentText: null,
      status: "replied",
    });
    await expectForgotten(robin.email, robin.text);
  });

  it("stores no text again when the removal lands while their answer is handled", async () => {
    const lead = await seedLeadTo(robin);
    await sendTo(lead, robin);
    await handOver(lead, sam);
    await accounts.runJobs();
    const findById = repositories.leadMessage.findById.bind(repositories.leadMessage);
    vi.spyOn(repositories.leadMessage, "findById")
      .mockImplementationOnce(findById)
      .mockImplementationOnce(async (id) => {
        await expect(remove()).resolves.toMatchObject({ messages: 1, texts: 1 });
        return findById(id);
      });

    await hear(() => unipile.answer(lastSent(), { body_plain: "Yes" }));

    await expect(leadState(lead.id)).resolves.toMatchObject({
      sentText: null,
      status: "replied",
    });
    await expect(remove()).resolves.toEqual({ ...NOTHING, messages: 1 });
    await expectForgotten(robin.email, robin.text);
  });
});

describe("removing a person who was written to on LinkedIn (integration)", () => {
  beforeEach(async () => {
    ({ accountId } = await accounts.connect(unipile, member, organization, "linkedin"));
  });

  async function talkOnLinkedin(): Promise<Lead> {
    const lead = await seedLeadTo(robin, draftsTo(robin, "direct"));
    const profile = unipile.linkedin.join(robin.link.slice(robin.link.lastIndexOf("/") + 1), {
      distance: "FIRST_DEGREE",
      id: robin.memberId,
    });
    await client.linkedin(member, lead);
    await client.message(member, lead, { address: robin.link, after: null, text: robin.text });
    await hear(() => unipile.write(accountId, profile, `Yes ${robin.text}`));
    await answer(lead, `Great ${robin.text}`);
    await expect(textsOf(lead)).resolves.toHaveLength(3);
    await expect(prisma.leadConnection.count({ where: { leadId: lead.id } })).resolves.toBe(1);
    await handOver(lead, sam);

    return lead;
  }

  it("deletes the conversation from a lead that has a new link, without any email address", async () => {
    const lead = await talkOnLinkedin();

    await expect(remove([robin.link], [])).resolves.toEqual({
      ...NOTHING,
      connections: 1,
      messages: 3,
      texts: 1,
    });

    await expectForgotten(robin.link, robin.memberId, robin.text);
    await expect(prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).resolves.toMatchObject({
      approachedAt: expect.any(Date),
      editedLinkedinUrl: sam.link,
      sentChannel: null,
      sentText: null,
      status: "replied",
    });
  });

  it("leaves a lead whose new contact gets the draft that was stored for LinkedIn", async () => {
    await accounts.connect(unipile, member, organization, "email");
    const lead = await seedLeadTo(robin, { ...draftsTo(robin), ...draftsTo(sam, "direct") });
    await sendTo(lead, robin);
    await handOver(lead, sam);
    await expect(remove()).resolves.toEqual({ ...NOTHING, messages: 1, texts: 1 });
    await expect(sendTo(lead, sam)).resolves.toMatchObject({ status: httpStatus.CONFLICT });

    unipile.linkedin.join(sam.link.slice(sam.link.lastIndexOf("/") + 1), {
      distance: "FIRST_DEGREE",
      id: sam.memberId,
    });
    await client.linkedin(member, lead);
    await client.message(member, lead, { address: sam.link, after: null, text: sam.text });

    await expect(client.thread(member, lead)).resolves.toMatchObject({
      messages: [{ sendTo: sam.link, state: "sent", text: sam.text }],
    });
  });

  it("finds by a member link what names the member ID, and shows the link of the rest", async () => {
    await talkOnLinkedin();

    const { beside, records } = await look([memberLinkOf(robin)], []);
    expect(records).toEqual({ ...NOTHING, connections: 1, messages: 1, texts: 1 });
    expect(beside).toContain(robin.link);

    await expect(remove([memberLinkOf(robin), robin.link], [])).resolves.toMatchObject({
      messages: 3,
    });
    await expectForgotten(robin.link, robin.memberId, robin.text);
  });
});

describe("one person in every place at once (integration)", () => {
  interface World {
    joined: string[];
    lead: Lead;
    words: string[];
  }

  const STEPS_TIMEOUT_MS = 180_000;
  const WRITES = /^(?:add|bringBack|delete|forget|keep|takeOut)/;
  const given = () => [robin.link, memberLinkOf(robin)];

  function pressTo(sendTo: string, { memberId, text }: Person, isDirect = false) {
    const [since, until] = [NOW.toISOString(), NOW.toISOString()];
    return { personId: isDirect ? memberId : null, sendTo, since, subject: null, text, until };
  }

  async function seedJoinedLinks(): Promise<string[]> {
    const [second, third, x] = [
      memberLinkOf(invent("second")),
      memberLinkOf(invent("third")),
      `https://x.com/r${robin.memberId.slice(5, 13)}`,
    ];
    await prisma.competitorEmployee.create({
      data: {
        memberUrl: second,
        name: robin.text,
        profileUrl: third,
        queryId: await seedQuery(),
        searchUrl: third,
      },
    });
    const { id: contactPersonId } = await prisma.person.create({
      data: { email: `home-${robin.email}`, name: robin.text, profileUrl: third, xUrl: x },
    });
    await seedReadyLead(organization, {
      lead: { contactPersonId, personKey: robin.link },
      signal: {
        authorMemberUrl: second,
        authorName: robin.text,
        authorProfileUrl: robin.link,
        source: "linkedin",
      },
    });
    await seedReadyLead(organization, {
      lead: { personKey: third },
      signal: { authorName: robin.text, authorProfileUrl: third, source: "linkedin" },
    });

    for (const personKey of [second, x]) {
      await seedReadyLead(organization, { lead: { personKey }, signal: null });
    }

    return [second, third, x].toSorted();
  }

  async function seedWorld(): Promise<World> {
    const [lead, other] = [await seedLeadTo(sam), await seedLeadTo(sam)];
    const strangers = await seedReadyLead(await seedPaidOrganization(), { signal: null });
    const direct = { channel: "direct", text: robin.text } satisfies MessageData;
    const incoming = { direction: "incoming", state: "received" } satisfies MessageData;
    const oldLink = `${robin.link}-before`;
    await prisma.lead.update({
      data: {
        messages: { direct: written(sam.text), email: written(robin.text, SUBJECT) },
        sentChannel: "email",
        sentText: robin.text,
        siteEmail: robin.email,
      },
      where: { id: lead.id },
    });
    await seedMessage(lead, { kind: "first", sendTo: robin.email, text: robin.text });
    await seedMessage(lead, { ...direct, ...incoming, sendTo: robin.link, sentFrom: robin.link });
    await seedMessage(lead, { ...incoming, sendTo: robin.email, sentFrom: sam.email });
    await seedMessage(lead, {
      ...direct,
      kind: "first",
      lostPresses: [pressTo(oldLink, robin, true)],
      personId: sam.memberId,
      sendTo: sam.link,
      text: sam.text,
    });
    await seedMessage(other, {
      bounces: [{ failure: "came_back", sendTo: robin.email }],
      failure: "refused",
      kind: "first",
      lostPresses: [pressTo(robin.email, robin)],
      state: "not_found",
    });
    await seedMessage(other, {
      ...direct,
      kind: "first",
      lostPresses: [pressTo(robin.link, robin, true), pressTo(sam.link, sam, true)],
      personId: robin.memberId,
      sendTo: oldLink,
    });
    await seedMessage(strangers, { ...direct, sendTo: robin.link });
    await seedConnection(other, oldLink, robin.memberId);
    await seedConnection(other, sam.link, sam.memberId);
    const joined = await seedJoinedLinks();
    const { email, link, memberId, text } = robin;

    return { joined, lead, words: [email, link, memberId, text, ...joined] };
  }

  async function expectOnlySam({ lead, words }: World): Promise<void> {
    await expectForgotten(...words);
    const left = await prisma.leadMessage.findMany({ where: { text: sam.text } });
    expect(left).toHaveLength(4);
    await expect(prisma.leadMessage.count()).resolves.toBe(4);
    expect(left).toEqual(
      expect.arrayContaining(
        [
          { failure: "refused", kind: "first", sendTo: sam.email, state: "failed" },
          { kind: "first", personId: sam.memberId, sendTo: sam.link, state: "unchecked" },
          { kind: "answer", sendTo: sam.email, sentFrom: sam.email, state: "received" },
          { kind: "first", personId: sam.memberId, sendTo: sam.link, state: "sent" },
        ].map((row) => expect.objectContaining({ ...row, bounces: [], lostPresses: [] })),
      ),
    );
    await expect(prisma.leadConnection.findMany()).resolves.toMatchObject([{ address: sam.link }]);
    await expect(prisma.lead.count({ where: { organizationId: lead.organizationId } }))
      .resolves //
      .toBe(2);
    await expect(prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).resolves.toMatchObject({
      approachedAt: expect.any(Date),
      messages: { direct: { text: sam.text } },
    });
  }

  async function stopBefore(step: number, work: () => Promise<unknown>): Promise<string | null> {
    const { competitorEmployee, lead, person, personRemoval, removedPerson, signal } = repositories;
    const spies: Array<{ mockRestore: () => void }> = [];
    let writes = 0;
    let stoppedAt: string | null = null;

    for (const repository of [
      competitorEmployee,
      lead,
      person,
      personRemoval,
      removedPerson,
      signal,
    ]) {
      const methods: unknown = Object.getPrototypeOf(repository);

      for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(methods))) {
        if (typeof value === "function" && WRITES.test(name)) {
          Object.defineProperty(repository, name, {
            configurable: true,
            value: async (...input: unknown[]): Promise<unknown> => {
              writes += 1;

              if (writes === step) {
                stoppedAt = name;
                throw new Error("D1 is down");
              }

              return Reflect.apply(value, repository, input);
            },
          });
          spies.push({ mockRestore: () => void Reflect.deleteProperty(repository, name) });
        }
      }
    }

    try {
      await work();
    } catch (err) {
      expect(err).toMatchObject({ message: "D1 is down" });
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }

    return stoppedAt;
  }

  it("is deleted in one run as it was counted, and a look alone changes nothing", async () => {
    const world = await seedWorld();
    const before = await everyStoredWord();
    const { linkedProfiles, records } = await look(given());
    expect(linkedProfiles).toEqual(world.joined);
    expect(records).toEqual({
      connections: 1,
      leads: 4,
      mentions: 3,
      messages: 4,
      people: 2,
      signals: 2,
      texts: 1,
      typedEmails: 1,
    });
    await expect(everyStoredWord()).resolves.toBe(before);

    await expect(remove(given())).resolves.toEqual(records);

    await expectOnlySam(world);
    const after = await everyStoredWord();
    await expect(remove(given())).resolves.toEqual(NOTHING);
    await expect(everyStoredWord()).resolves.toBe(after);
  });

  it.each([
    ["", async () => Promise.resolve()],
    [" and the morning job after it", finishRemovals],
  ] as const)(
    "is deleted by a run with the same lines after a run that stopped at any step%s",
    async (_name, runBetween) => {
      const steps = new Set<string>();

      for (let step = 1; ; step += 1) {
        [robin, sam] = [invent("robin"), invent("sam")];
        await removeSeededOrganizations();
        organization = await seedPaidOrganization();
        ({ member } = organization);
        const world = await seedWorld();
        const person = await look(given());
        const stoppedAt = await stopBefore(step, async () => removeStoredPerson(person));

        if (stoppedAt === null) {
          break;
        }

        steps.add(stoppedAt);
        await runBetween();
        await remove(given());
        await expectOnlySam(world);
        await expect(remove(given())).resolves.toEqual(NOTHING);
      }

      expect([...steps].toSorted()).toEqual([
        "add",
        "bringBackOthers",
        "deleteByIds",
        "deleteByProfileUrl",
        "deleteConnections",
        "deleteMessages",
        "forgetText",
        "forgetTypedEmails",
        "keepApproaches",
        "takeOutMentions",
      ]);
    },
    STEPS_TIMEOUT_MS,
  );

  it("keeps every message on other people's leads when the engine removes the person", async () => {
    const world = await seedWorld();
    const stored = async () => [
      await prisma.leadMessage.findMany({ orderBy: { id: "asc" } }),
      await prisma.leadConnection.findMany({ orderBy: { id: "asc" } }),
      await prisma.lead.findMany({ where: { id: world.lead.id } }),
    ];
    const before = await stored();

    await expect(removePerson(robin.link)).resolves.toEqual({ leads: 4, people: 2, signals: 2 });
    await finishRemovals();

    await expect(stored()).resolves.toEqual(before);
  });
});

describe("what is shown before a person is removed (integration)", () => {
  async function seedLead(personKey: string, data: LeadData) {
    return seedReadyLead(organization, { lead: { ...data, personKey }, signal: null });
  }

  it("names every other link and address beside them, and none of a company", async () => {
    const [kim, lee] = [invent("kim"), invent("lee")];
    const found = await prisma.person.create({
      data: { email: robin.email.toUpperCase(), name: "Robin Example", profileUrl: robin.link },
    });
    await seedLead(sam.link, {
      editedEmail: `typed-${robin.email}`,
      editedLinkedinUrl: robin.link,
    });
    await seedLead(kim.link, { contactPersonId: found.id, siteEmail: `site-${robin.email}` });
    await seedLead("company:orbit.example", { editedLinkedinUrl: robin.link });
    await seedLead(robin.link, { editedXUrl: "https://x.com/robin_x" });
    const lead = await seedLead(lee.link, { editedEmail: lee.email });
    const answered = { kind: "answer", leadId: lead.id, occurredAt: NOW } as const;
    const { organizationId } = organization;
    await prisma.leadMessage.createMany({
      data: [
        {
          ...answered,
          channel: "direct",
          direction: "outgoing",
          organizationId,
          personId: robin.memberId,
          pressId: randomUUID(),
          sendTo: robin.link,
          state: "sent",
          text: robin.text,
        },
        {
          ...answered,
          channel: "email",
          direction: "incoming",
          organizationId,
          pressId: randomUUID(),
          sendTo: `Home-${robin.email}`,
          sentFrom: robin.email,
          state: "received",
          text: robin.text,
        },
      ],
    });
    await seedReadyLead(organization, {
      lead: { personKey: "https://forum.example/members/1" },
      person: {
        email: robin.email,
        name: "Robin Example",
        profileUrl: "https://x.com/same_email",
      },
      signal: null,
    });
    await prisma.person.create({
      data: { name: "robin example", profileUrl: "https://x.com/same_name" },
    });

    await expect(look()).resolves.toMatchObject({
      beside: [
        "https://forum.example/members/1",
        kim.link,
        lee.link,
        memberLinkOf(robin),
        "https://x.com/robin_x",
        "https://x.com/same_email",
        sam.link,
        lee.email,
        `home-${robin.email}`,
        `site-${robin.email}`,
        `typed-${robin.email}`,
      ].toSorted(),
      linkedProfiles: [],
      names: ["Robin Example"],
      records: { ...NOTHING, leads: 4, messages: 2, people: 1 },
      sameNameProfiles: ["https://x.com/same_name"],
    });
  });

  it("names what only the rows that go lead to", async () => {
    const [kim, lee] = [invent("kim"), invent("lee")];
    const [oldLink, listed] = [`${robin.link}-before`, `${robin.link}-listed`];
    const lead = await seedLead(robin.link, { editedEmail: robin.email });
    await seedMessage(lead, {
      bounces: [{ failure: "came_back", sendTo: `old-${robin.email}` }],
      sendTo: `home-${robin.email}`,
    });
    await seedMessage(lead, {
      direction: "incoming",
      sendTo: `reply-${robin.email}`,
      sentFrom: `work-${robin.email}`,
      state: "received",
    });
    await seedConnection(lead, oldLink, robin.memberId);
    await prisma.person.create({
      data: { email: robin.email, name: "Kim Example", profileUrl: kim.link },
    });
    const place = { memberUrl: memberLinkOf(lee), name: "Robin" };
    await prisma.competitorEmployee.createMany({
      data: [
        { ...place, profileUrl: robin.link, queryId: await seedQuery(), searchUrl: robin.link },
        { ...place, profileUrl: listed, queryId: await seedQuery(), searchUrl: listed },
      ],
    });

    await expect(look()).resolves.toMatchObject({
      beside: [
        kim.link,
        oldLink,
        listed,
        memberLinkOf(robin),
        `home-${robin.email}`,
        `old-${robin.email}`,
        `reply-${robin.email}`,
        `work-${robin.email}`,
      ].toSorted(),
      linkedProfiles: [memberLinkOf(lee)],
      records: { ...NOTHING, leads: 1, people: 2 },
    });
  });

  it("names what is typed beside an address that is taken off, and keeps it", async () => {
    const typed = {
      editedCompany: "Acme",
      editedEmail: robin.email,
      editedLocation: "Berlin",
      editedName: "Robin Example",
      editedPosition: "CFO",
    };
    const lead = await seedLead(sam.link, typed);
    await seedLead(robin.link, { ...typed, editedName: "On their own lead" });
    await seedLead(`${sam.link}-2`, { editedEmail: robin.email });

    await expect(look()).resolves.toMatchObject({
      typedBeside: ["Robin Example, CFO, Acme, Berlin"],
    });
    await expect(remove()).resolves.toEqual({ ...NOTHING, leads: 1, typedEmails: 2 });

    await expect(prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).resolves.toMatchObject({
      ...typed,
      editedEmail: null,
    });
  });

  it("deletes a lead that only their second link leads to since", async () => {
    const xLink = "https://x.com/robin_example";
    const { id: contactPersonId } = await prisma.person.create({
      data: { name: "Robin Example", profileUrl: robin.link },
    });
    const { id } = await seedLead("company:orbit.example", {});
    await prisma.lead.update({
      data: { contactPersonId, editedXUrl: xLink, messages: draftsTo(robin) },
      where: { id },
    });
    const person = await look([xLink, robin.link]);
    expect(person.records).toEqual({ ...NOTHING, leads: 1, people: 1 });
    await prisma.lead.update({ data: { editedXUrl: null }, where: { id } });

    await expect(removeStoredPerson(person)).resolves.toEqual(person.records);
    await expectForgotten(robin.link, robin.text);
  });

  it("keeps their record when another lead uses it since, for the morning job to delete", async () => {
    const { id: contactPersonId } = await prisma.person.create({
      data: { name: "Robin Example", profileUrl: robin.link },
    });
    const { id } = await seedLead("company:orbit.example", {});
    const person = await look();
    expect(person.records).toEqual({ ...NOTHING, people: 1 });
    await prisma.lead.update({
      data: { contactPersonId, messages: draftsTo(robin) },
      where: { id },
    });

    await expect(removeStoredPerson(person)).resolves.toEqual(NOTHING);
    await expect(prisma.lead.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject({
      contactPersonId,
    });

    await finishRemovals();
    await expect(prisma.lead.count({ where: { id } })).resolves.toBe(0);
    await expect(prisma.person.count()).resolves.toBe(0);
    await expectForgotten(robin.link, robin.text);
  });
});
