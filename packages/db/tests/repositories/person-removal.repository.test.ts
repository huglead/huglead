import type { LeadMessageState } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { LeadMessageRepository } from "../../src/repositories/lead-message.repository.js";
import {
  type PersonAddresses,
  PersonRemovalRepository,
  type PersonRow,
} from "../../src/repositories/person-removal.repository.js";
import {
  seedLead,
  seedOrganization,
  seedPerson,
  seedProduct,
  seedUser,
} from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-12-28T12:00:00.000Z");
const PROPERTY_TIMEOUT_MS = 60_000;
const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-a[\da-f]{3}-[\da-f]{12}$/;
const LINK = "https://linkedin.com/in/robin-example";
const OLD_LINK = "https://linkedin.com/in/robin-before";
const SAM_LINK = "https://linkedin.com/in/sam-example";
const EMAIL = "robin@acme.example";
const SAM_EMAIL = "sam@acme.example";
const MEMBER = "ACoAAExampleRobin";
const SAM_MEMBER = "ACoAAExampleSam";

const ROBIN: PersonAddresses = { emails: [EMAIL], links: [LINK], memberIds: [MEMBER] };

type MessageData = Partial<Prisma.LeadMessageUncheckedCreateInput>;

const TO_ROBIN = { channel: "direct", sendTo: LINK } satisfies MessageData;
const EMAIL_TO_ROBIN = { channel: "email", sendTo: EMAIL } satisfies MessageData;
const EMAIL_TO_SAM = { channel: "email", sendTo: SAM_EMAIL } satisfies MessageData;
const FROM_ROBIN = {
  channel: "direct",
  direction: "incoming",
  kind: "answer",
  sendTo: LINK,
  sentFrom: LINK,
  state: "received",
} satisfies MessageData;
const EMAIL_FROM_SAM = {
  ...FROM_ROBIN,
  channel: "email",
  sendTo: SAM_EMAIL,
  sentFrom: SAM_EMAIL,
} satisfies MessageData;

function removal(): PersonRemovalRepository {
  return new PersonRemovalRepository(d1.client);
}

function pressTo(sendTo: string, personId: string | null = null) {
  return {
    personId,
    sendTo,
    since: "2026-12-28T10:00:00.000Z",
    subject: "Earlier",
    text: `Hi ${sendTo}`,
    until: "2026-12-28T11:00:00.000Z",
  };
}

function bounceOf(sendTo: string) {
  return { failure: "came_back", sendTo };
}

function messageData(id: string, data: MessageData): Prisma.LeadMessageUncheckedCreateInput {
  return {
    id,
    channel: "email",
    direction: "outgoing",
    kind: "answer",
    leadId: "l_1",
    occurredAt: NOW,
    organizationId: "o_1",
    pressId: `press_${id}`,
    sendTo: SAM_EMAIL,
    sentFrom: "ada@customer.example",
    state: "sent",
    text: `Text of ${id}`,
    ...data,
  };
}

async function seedMessage(id: string, data: MessageData): Promise<void> {
  await d1.client.leadMessage.create({ data: messageData(id, data) });
}

async function seedConnection(
  id: string,
  data: Partial<Prisma.LeadConnectionUncheckedCreateInput>,
): Promise<void> {
  await d1.client.sendingAccount.create({
    data: {
      id,
      attemptedAt: NOW,
      kind: "linkedin",
      organizationId: "o_1",
      state: id,
      userId: "u_1",
    },
  });
  await d1.client.leadConnection.create({
    data: {
      id,
      address: SAM_LINK,
      leadId: "l_1",
      organizationId: "o_1",
      readAt: NOW,
      sendingAccountId: id,
      ...data,
    },
  });
}

async function message(id: string) {
  return d1.client.leadMessage.findUniqueOrThrow({ where: { id } });
}

async function lead(id = "l_1") {
  return d1.client.lead.findUniqueOrThrow({ where: { id } });
}

async function everything() {
  return [
    await d1.client.lead.findMany({ orderBy: { id: "asc" } }),
    await d1.client.leadMessage.findMany({ orderBy: { id: "asc" } }),
    await d1.client.leadConnection.findMany({ orderBy: { id: "asc" } }),
  ];
}

async function idsOf(person: PersonAddresses, kind: PersonRow["kind"]): Promise<string[]> {
  const rows = await removal().list(person);
  return [...new Set(rows.filter((row) => row.kind === kind).map(({ id }) => id))].toSorted();
}

async function removeAll(person: PersonAddresses) {
  const [connections, mentions, messages, texts, typed] = [
    await idsOf(person, "connection"),
    await idsOf(person, "mention"),
    await idsOf(person, "message"),
    await idsOf(person, "text"),
    await idsOf(person, "typed_email"),
  ];
  const found = [connections, mentions, messages, texts, typed].map(({ length }) => length);
  await removal().keepApproaches([...connections, ...mentions, ...messages]);
  const typedEmails = await removal().forgetTypedEmails(person, typed);
  const cleaned = await removal().takeOutMentions(person, [...mentions, ...messages]);
  let forgotten = 0;

  for (const id of texts) {
    forgotten += await removal().forgetText(person, id);
  }

  const broughtBack = await removal().bringBackOthers(person, messages);
  const deleted = await removal().deleteMessages(person, messages);
  const unlinked = await removal().deleteConnections(person, connections);

  expect([
    unlinked,
    cleaned.filter((id) => mentions.includes(id)).length,
    broughtBack + deleted,
    forgotten,
    typedEmails,
  ]).toEqual(found);

  return { connections: unlinked, mentions: mentions.length, messages: messages.length };
}

beforeEach(async () => {
  await seedUser(d1.client, "u_1");

  for (const [organizationId, productId, leadId] of [
    ["o_1", "p_1", "l_1"],
    ["o_2", "p_2", "l_2"],
  ] as const) {
    await seedOrganization(d1.client, organizationId);
    await seedProduct(d1.client, productId, organizationId);
    await seedLead(d1.client, leadId, { organizationId, productId });
  }
});

describe("the messages of one person on D1", () => {
  it.each<[string, MessageData]>([
    ["a message to their link", TO_ROBIN],
    ["an email to them in other letters", { sendTo: " Robin@ACME.example " }],
    [
      "a message to their member ID at an old link",
      { ...TO_ROBIN, personId: MEMBER, sendTo: OLD_LINK },
    ],
    ["an answer from their link", FROM_ROBIN],
    ["an email from them", { ...EMAIL_FROM_SAM, sentFrom: "ROBIN@acme.example" }],
  ])("are found and deleted in every organization: %s", async (_name, data) => {
    await seedMessage("theirs", data);
    await seedMessage("elsewhere", { ...data, leadId: "l_2", organizationId: "o_2" });

    await expect(idsOf(ROBIN, "message")).resolves.toEqual(["elsewhere", "theirs"]);
    await expect(removeAll(ROBIN)).resolves.toMatchObject({ messages: 2 });
    await expect(d1.client.leadMessage.count()).resolves.toBe(0);
  });

  it.each<[string, MessageData]>([
    ["mail that the person sent as a customer", { ...EMAIL_TO_SAM, sentFrom: EMAIL }],
    ["mail to a colleague", EMAIL_TO_SAM],
    ["mail from a colleague", EMAIL_FROM_SAM],
    ["mail to an address that ends like theirs", { sendTo: `x${EMAIL}` }],
    ["mail to an address with a tag", { sendTo: "robin+a@acme.example" }],
    ["a message to a longer link", { ...TO_ROBIN, sendTo: `${LINK}-2` }],
    ["a link in other letters", { ...TO_ROBIN, sendTo: LINK.toUpperCase() }],
    [
      "a member ID in other letters",
      { ...TO_ROBIN, personId: MEMBER.toLowerCase(), sendTo: SAM_LINK },
    ],
    [
      "a lost press to a member ID in other letters",
      {
        ...TO_ROBIN,
        lostPresses: [pressTo(OLD_LINK, MEMBER.toUpperCase())],
        sendTo: SAM_LINK,
        state: "not_found",
      },
    ],
    ["a comment below a post", { ...TO_ROBIN, channel: "reply" }],
    [
      "a chat message to something that reads like the email",
      { ...EMAIL_TO_ROBIN, channel: "direct" },
    ],
  ])("are never %s", async (_name, data) => {
    await seedMessage("others", data);
    const before = await everything();

    await expect(removal().list(ROBIN)).resolves.toEqual([]);
    await expect(removeAll(ROBIN)).resolves.toMatchObject({ mentions: 0, messages: 0 });
    await expect(everything()).resolves.toEqual(before);
  });

  it("match no email address and no connection when only another link is given", async () => {
    await seedMessage("to", EMAIL_TO_ROBIN);
    await seedMessage("from", { ...EMAIL_FROM_SAM, sendTo: EMAIL, sentFrom: EMAIL });
    await seedMessage("listed", {
      bounces: [bounceOf(EMAIL)],
      lostPresses: [pressTo(EMAIL)],
      state: "unchecked",
    });
    await seedConnection("c_1", { address: LINK, personId: MEMBER });
    const before = await everything();

    await removeAll({ emails: [], links: [OLD_LINK], memberIds: [] });
    await expect(everything()).resolves.toEqual(before);
  });

  it("are left alone once their row holds a message to somebody else", async () => {
    await seedMessage("reused", { ...EMAIL_TO_ROBIN, kind: "first" });
    await seedConnection("c_1", { address: LINK });
    await d1.client.lead.update({ data: { editedEmail: EMAIL }, where: { id: "l_1" } });
    await d1.client.leadMessage.update({ data: { sendTo: SAM_EMAIL }, where: { id: "reused" } });
    await d1.client.leadConnection.updateMany({ data: { address: SAM_LINK } });
    await d1.client.lead.update({ data: { editedEmail: SAM_EMAIL }, where: { id: "l_1" } });
    const before = await everything();

    await expect(removal().takeOutMentions(ROBIN, ["reused"])).resolves.toEqual([]);
    await expect(removal().forgetText(ROBIN, "reused")).resolves.toBe(0);
    await expect(removal().bringBackOthers(ROBIN, ["reused"])).resolves.toBe(0);
    await expect(removal().deleteMessages(ROBIN, ["reused"])).resolves.toBe(0);
    await expect(removal().deleteConnections(ROBIN, ["c_1"])).resolves.toBe(0);
    await expect(removal().forgetTypedEmails(ROBIN, ["l_1"])).resolves.toBe(0);
    await expect(everything()).resolves.toEqual(before);
  });

  it("are left alone when they were not counted", async () => {
    await seedMessage("later", { ...EMAIL_TO_ROBIN, lostPresses: [pressTo(SAM_EMAIL)] });
    await seedConnection("c_later", { address: LINK });
    await d1.client.lead.update({ data: { editedEmail: EMAIL }, where: { id: "l_1" } });
    const before = await everything();

    for (const ids of [[], ["other"]]) {
      await removal().keepApproaches(ids);
      await expect(removal().takeOutMentions(ROBIN, ids)).resolves.toEqual([]);
      await expect(removal().bringBackOthers(ROBIN, ids)).resolves.toBe(0);
      await expect(removal().deleteMessages(ROBIN, ids)).resolves.toBe(0);
      await expect(removal().deleteConnections(ROBIN, ids)).resolves.toBe(0);
      await expect(removal().forgetTypedEmails(ROBIN, ids)).resolves.toBe(0);
    }

    await expect(everything()).resolves.toEqual(before);
  });

  it("are deleted when there are more than one query may name", async () => {
    const count = 130;
    const ids = Array.from({ length: count }, (_, index) => `m_${String(index)}`);
    const leads = Array.from({ length: count }, (_, index) => `many_${String(index)}`);
    const accounts = {
      attemptedAt: NOW,
      kind: "linkedin",
      organizationId: "o_1",
      userId: "u_1",
    } as const;

    for (const id of leads) {
      const place = { organizationId: "o_1", productId: "p_1" };
      await seedLead(d1.client, id, place, { editedEmail: EMAIL });
    }

    await d1.client.leadMessage.createMany({
      data: ids.flatMap((id, index) => {
        const leadId = leads[index] ?? "l_1";
        const replyTo = { ...EMAIL_FROM_SAM, leadId, sendTo: EMAIL };
        return [messageData(id, { ...EMAIL_TO_ROBIN, leadId }), messageData(`r_${id}`, replyTo)];
      }),
    });
    await d1.client.sendingAccount.createMany({
      data: ids.map((id) => ({ ...accounts, id, state: id })),
    });
    await d1.client.leadConnection.createMany({
      data: ids.map((id) => ({
        address: LINK,
        leadId: "l_1",
        organizationId: "o_1",
        readAt: NOW,
        sendingAccountId: id,
      })),
    });

    await expect(removeAll(ROBIN)).resolves.toEqual({
      connections: count,
      mentions: count,
      messages: count,
    });
    await expect(d1.client.lead.count({ where: { approachedAt: { not: null } } })).resolves.toBe(
      count,
    );
    await expect(removal().list(ROBIN)).resolves.toEqual([]);
  });
});

describe("a lost or returned message to the person on D1", () => {
  it.each([
    ["an email address", pressTo("Robin@acme.example"), pressTo(SAM_EMAIL), "email"],
    ["a link", pressTo(LINK), pressTo(SAM_LINK), "direct"],
    ["a member ID", pressTo(OLD_LINK, MEMBER), pressTo(OLD_LINK, SAM_MEMBER), "direct"],
  ] as const)(
    "is taken out of a message to somebody else by %s",
    async (_name, theirs, others, channel) => {
      const sam = channel === "email" ? SAM_EMAIL : SAM_LINK;
      await seedMessage("to-sam", {
        bounces: [bounceOf(sam), bounceOf(theirs.sendTo === OLD_LINK ? LINK : theirs.sendTo)],
        channel,
        lostPresses: [theirs, others],
        sendTo: sam,
        state: "not_found",
      });

      await expect(removeAll(ROBIN)).resolves.toMatchObject({ mentions: 1, messages: 0 });

      const left = await message("to-sam");
      expect(left).toMatchObject({
        bounces: [bounceOf(sam)],
        id: "to-sam",
        lostPresses: [others],
        pressId: "press_to-sam",
        state: "not_found",
        text: "Text of to-sam",
      });
      await expect(removeAll(ROBIN)).resolves.toMatchObject({ mentions: 0 });
      await expect(message("to-sam")).resolves.toEqual(left);
    },
  );

  it("is taken out from between entries that nothing can be read from", async () => {
    const unreadable = [null, "robin@acme.example", 5, true, [], {}, { sendTo: null }];
    await seedMessage("to-sam", {
      bounces: [null, bounceOf(EMAIL), "x"],
      lostPresses: [...unreadable, pressTo(EMAIL)],
      state: "unchecked",
    });

    await expect(removeAll(ROBIN)).resolves.toMatchObject({ mentions: 1 });

    await expect(message("to-sam")).resolves.toMatchObject({
      bounces: [null, "x"],
      lostPresses: unreadable,
      state: "unchecked",
    });
  });

  it.each<[LeadMessageState, MessageData, LeadMessageState]>([
    ["not_found", { failure: "refused" }, "failed"],
    ["not_found", { failure: "wrong_address" }, "bounced"],
    ["unchecked", { failure: "came_back" }, "bounced"],
    ["unchecked", { failure: null }, "failed"],
    ["not_found", { failure: "refused", unsureSince: NOW }, "not_found"],
    ["sending", {}, "sending"],
    ["sent", {}, "sent"],
  ])("leaves a %s message with %o as %s", async (state, data, settled) => {
    await seedMessage("to-sam", { lostPresses: [pressTo(EMAIL)], state, ...data });

    await removeAll(ROBIN);

    await expect(message("to-sam")).resolves.toMatchObject({ lostPresses: [], state: settled });
  });

  it("makes room for the lost one to somebody else that it replaced", async () => {
    const [first, second] = [pressTo(SAM_EMAIL), pressTo("kim@acme.example")];
    await seedMessage("m_1", {
      ...EMAIL_TO_ROBIN,
      bounces: [bounceOf(EMAIL)],
      failure: "came_back",
      lostPresses: [pressTo(EMAIL), first, second],
      messageId: "<1@mail.example>",
      recordedAt: NOW,
      state: "bounced",
      threadId: "thread_1",
      unipileMessageId: "email_1",
    });

    await expect(removeAll(ROBIN)).resolves.toMatchObject({ mentions: 0, messages: 1 });

    const left = await d1.client.leadMessage.findMany();
    expect(left).toHaveLength(1);
    const [broughtBack] = left;
    expect(broughtBack).toMatchObject({
      bounces: [],
      failure: null,
      id: expect.stringMatching(UUID),
      lostPresses: [second],
      messageId: null,
      occurredAt: new Date(first.until),
      personId: null,
      pressId: expect.stringMatching(UUID),
      recordedAt: null,
      sendTo: SAM_EMAIL,
      sentFrom: null,
      state: "unchecked",
      subject: first.subject,
      text: first.text,
      threadId: null,
      unipileMessageId: null,
      unsureSince: new Date(first.since),
    });
    expect(broughtBack?.id).not.toBe(broughtBack?.pressId);
    expect(JSON.stringify(broughtBack)).not.toContain(EMAIL);
    await expect(removeAll(ROBIN)).resolves.toMatchObject({ messages: 0 });
    await expect(d1.client.leadMessage.findMany()).resolves.toEqual(left);
  });

  it("makes room for a chat message with a member ID and no subject", async () => {
    const press = { ...pressTo(SAM_LINK, SAM_MEMBER), subject: null };
    await seedMessage("m_1", {
      ...TO_ROBIN,
      lostPresses: [press],
      subject: "Robin",
      state: "sent",
    });

    await removeAll(ROBIN);

    const [stored] = await new LeadMessageRepository(d1.client).listByLead({
      leadId: "l_1",
      organizationId: "o_1",
    });
    expect(stored).toMatchObject({
      lostPresses: [],
      personId: SAM_MEMBER,
      sendTo: SAM_LINK,
      subject: null,
    });
  });

  it("brings back dates that are stored and compared like every other", async () => {
    const press = pressTo(SAM_EMAIL);
    await seedMessage("m_1", { ...EMAIL_TO_ROBIN, lostPresses: [press] });
    await seedMessage("m_2", {
      occurredAt: new Date(press.until),
      unsureSince: new Date(press.since),
    });

    await removeAll(ROBIN);

    const stored = await d1.client.$queryRaw`
      SELECT DISTINCT quote("occurredAt") AS "occurred", quote("unsureSince") AS "since"
      FROM "lead_message"
    `;
    expect(stored).toEqual([
      {
        occurred: "'2026-12-28T11:00:00.000+00:00'",
        since: "'2026-12-28T10:00:00.000+00:00'",
      },
    ]);
    await expect(
      d1.client.leadMessage.count({
        where: {
          occurredAt: new Date(press.until),
          unsureSince: { gte: new Date(press.since), lt: new Date(press.until) },
        },
      }),
    ).resolves.toBe(2);
  });
});

describe("somebody else's answer that asks for replies at the person's address on D1", () => {
  it("stays, and is answered where it came from", async () => {
    await seedMessage("from-sam", { ...EMAIL_FROM_SAM, sendTo: "Robin@acme.example" });

    await expect(removeAll(ROBIN)).resolves.toMatchObject({ mentions: 1, messages: 0 });

    await expect(message("from-sam")).resolves.toMatchObject({
      sendTo: SAM_EMAIL,
      sentFrom: SAM_EMAIL,
      state: "received",
      text: "Text of from-sam",
    });
    await expect(removal().list(ROBIN)).resolves.toEqual([]);
  });
});

describe("the messages of everybody else on D1", () => {
  const places = [
    { channel: "email", personId: null, sendTo: EMAIL },
    { channel: "email", personId: null, sendTo: SAM_EMAIL },
    { channel: "direct", personId: null, sendTo: LINK },
    ...[OLD_LINK, SAM_LINK].flatMap((sendTo) =>
      [null, MEMBER, SAM_MEMBER].map(
        (personId) => ({ channel: "direct", personId, sendTo }) as const,
      ),
    ),
  ] as const;
  type Place = (typeof places)[number];

  const sameChannel = ({ channel }: Place) =>
    fc.constantFrom(...places.filter((place) => place.channel === channel));
  const rowArbitrary = fc.constantFrom(...places).chain((place) =>
    fc.record({
      bounces: fc.array(sameChannel(place), { maxLength: 2 }),
      lostPresses: fc.array(sameChannel(place), { maxLength: 3 }),
      place: fc.constant(place),
      sentFrom: fc.constantFrom(EMAIL, SAM_EMAIL, "ada@customer.example"),
      state: fc.constantFrom<LeadMessageState[]>("sent", "not_found", "unchecked", "bounced"),
    }),
  );
  const answerArbitrary = fc
    .constantFrom(...places)
    .chain((from) => fc.record({ from: fc.constant(from), replyTo: sameChannel(from) }));

  function isRobins({ personId, sendTo }: Pick<Place, "personId" | "sendTo">): boolean {
    return sendTo === EMAIL || sendTo === LINK || personId === MEMBER;
  }

  function inOrder(rows: readonly object[]): string[] {
    return rows.map((row) => JSON.stringify(row)).toSorted();
  }

  it(
    "keep their text and addresses, and a second run changes nothing",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(rowArbitrary, { maxLength: 5, minLength: 1 }),
          fc.array(answerArbitrary, { maxLength: 2 }),
          async (rows, answers) => {
            await d1.client.leadMessage.deleteMany();

            for (const [index, { bounces, lostPresses, place, ...row }] of rows.entries()) {
              await seedMessage(`m_${String(index)}`, {
                ...row,
                ...place,
                bounces: bounces.map(({ sendTo }) => bounceOf(sendTo)),
                lostPresses: lostPresses.map(({ personId, sendTo }) => pressTo(sendTo, personId)),
              });
            }

            for (const [index, { from, replyTo }] of answers.entries()) {
              await seedMessage(`a_${String(index)}`, {
                ...FROM_ROBIN,
                channel: from.channel,
                sendTo: replyTo.sendTo,
                sentFrom: from.sendTo,
              });
            }

            const keptRows = rows.flatMap(({ bounces, lostPresses, place }, index) => {
              const others = lostPresses
                .filter((press) => !isRobins(press))
                .map(({ personId, sendTo }) => pressTo(sendTo, personId));
              const own = { ...place, text: `Text of m_${String(index)}` };
              const [last, ...earlier] = isRobins(place) ? others : [own, ...others];

              return last === undefined
                ? []
                : [
                    {
                      bounces: bounces
                        .filter(({ sendTo }) => !isRobins({ personId: null, sendTo }))
                        .map(({ sendTo }) => bounceOf(sendTo)),
                      lostPresses: earlier,
                      personId: last.personId,
                      sendTo: last.sendTo,
                      text: last.text,
                    },
                  ];
            });
            const keptAnswers = answers.flatMap(({ from, replyTo }, index) =>
              isRobins({ personId: null, sendTo: from.sendTo })
                ? []
                : [
                    {
                      bounces: [],
                      lostPresses: [],
                      personId: null,
                      sendTo: isRobins({ personId: null, sendTo: replyTo.sendTo })
                        ? from.sendTo
                        : replyTo.sendTo,
                      text: `Text of a_${String(index)}`,
                    },
                  ],
            );

            await removeAll(ROBIN);

            const left = await d1.client.leadMessage.findMany({ orderBy: { id: "asc" } });
            expect(
              inOrder(
                left.map(({ bounces, lostPresses, personId, sendTo, text }) => ({
                  bounces,
                  lostPresses,
                  personId,
                  sendTo,
                  text,
                })),
              ),
            ).toEqual(inOrder([...keptRows, ...keptAnswers]));
            await expect(removal().list(ROBIN)).resolves.toEqual([]);
            await removeAll(ROBIN);
            await expect(
              d1.client.leadMessage.findMany({ orderBy: { id: "asc" } }),
            ).resolves.toEqual(left);
          },
        ),
        { numRuns: 60 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("the LinkedIn connections of one person on D1", () => {
  it("are found by link and by member ID, and nobody else's are", async () => {
    await seedConnection("c_link", { address: LINK, personId: SAM_MEMBER });
    await seedConnection("c_member", { address: OLD_LINK, personId: MEMBER });
    await seedConnection("c_sam", { address: SAM_LINK, personId: SAM_MEMBER });
    await seedConnection("c_letters", { address: OLD_LINK, personId: MEMBER.toLowerCase() });

    await expect(idsOf(ROBIN, "connection")).resolves.toEqual(["c_link", "c_member"]);
    await expect(removeAll(ROBIN)).resolves.toMatchObject({ connections: 2 });

    const left = await d1.client.leadConnection.findMany({ orderBy: { id: "asc" } });
    expect(left.map(({ id }) => id)).toEqual(["c_letters", "c_sam"]);
  });
});

describe("a lead that somebody else is the contact of now, on D1", () => {
  const DRAFTS = {
    direct: { subject: null, text: "Hi there" },
    email: { subject: "Hello", text: "Text of first" },
  };
  const SENT = { sentChannel: "email", sentText: "Text of first" } as const;

  async function setLead(data: Prisma.LeadUncheckedUpdateInput): Promise<void> {
    await d1.client.lead.update({ data, where: { id: "l_1" } });
  }

  it("loses the text, draft and reason of the message the person got", async () => {
    const best = { channel: "email", channelReason: "Robin answers mail" } as const;
    await seedMessage("first", { ...EMAIL_TO_ROBIN, kind: "first" });
    await d1.client.lead.updateMany({
      data: { ...SENT, ...best, messages: DRAFTS, status: "contacted" },
    });

    await removeAll(ROBIN);

    await expect(lead()).resolves.toMatchObject({
      channel: null,
      channelReason: null,
      messages: { direct: DRAFTS.direct },
      sentChannel: null,
      sentText: null,
      status: "contacted",
    });
    await expect(lead("l_2")).resolves.toMatchObject({ ...SENT, ...best, messages: DRAFTS });
  });

  it("loses a sent text that has no draft on its channel", async () => {
    await seedMessage("first", { ...EMAIL_TO_ROBIN, kind: "first" });
    await setLead({ ...SENT, messages: { direct: DRAFTS.direct } });

    await removeAll(ROBIN);

    await expect(lead()).resolves.toMatchObject({
      messages: { direct: DRAFTS.direct },
      sentChannel: null,
      sentText: null,
    });
  });

  it("loses the draft of a message that never reached the person, and keeps what was sent", async () => {
    await seedMessage("first", { ...EMAIL_TO_ROBIN, kind: "first", state: "failed" });
    const sent = { sentChannel: "direct", sentText: "Hi Sam" } as const;
    const best = { channel: "direct", channelReason: "Sam reads LinkedIn" } as const;
    await setLead({ ...sent, ...best, messages: DRAFTS });

    await removeAll(ROBIN);

    await expect(lead()).resolves.toMatchObject({
      ...sent,
      ...best,
      messages: { direct: DRAFTS.direct },
    });
  });

  it.each<[string, MessageData]>([
    ["its message went to the new contact", { ...EMAIL_TO_SAM, kind: "first" }],
    ["the person got other words", { ...EMAIL_TO_ROBIN, kind: "first", text: "Something else" }],
    ["the person got an answer with the same words", EMAIL_TO_ROBIN],
    ["the person got them on another channel", { ...TO_ROBIN, kind: "first" }],
  ])("keeps its text when %s", async (_name, data) => {
    await seedMessage("first", { text: "Text of first", ...data });
    await setLead({ ...SENT, messages: DRAFTS });

    await removeAll(ROBIN);

    await expect(lead()).resolves.toMatchObject({ ...SENT, messages: DRAFTS });
  });

  it("still counts as approached when what may have gone out is deleted", async () => {
    const approaches = async () => [(await lead()).approachedAt, (await lead("l_2")).approachedAt];
    await seedMessage("failed", { ...TO_ROBIN, state: "failed" });
    await seedConnection("c_read", { address: LINK, relation: "stranger" });
    await removal().keepApproaches(["c_read", "failed"]);
    await expect(approaches()).resolves.toEqual([null, null]);

    await seedMessage("sent", TO_ROBIN);
    await removal().keepApproaches(["failed", "sent"]);
    await expect(approaches()).resolves.toEqual([expect.any(Date), null]);

    const [since] = await approaches();
    await seedConnection("c_asked", {
      acceptedAt: NOW,
      address: LINK,
      leadId: "l_2",
      relation: "connected",
    });
    await removal().keepApproaches(["sent", "c_asked"]);
    await expect(approaches()).resolves.toEqual([since, expect.any(Date)]);
  });

  it("loses the address typed or found for the person, and no other", async () => {
    await setLead({ editedEmail: "Robin@acme.example", messages: DRAFTS, siteEmail: SAM_EMAIL });
    await d1.client.lead.update({
      data: { editedEmail: `x${EMAIL}`, siteEmail: EMAIL },
      where: { id: "l_2" },
    });

    await expect(idsOf(ROBIN, "typed_email")).resolves.toEqual(["l_1", "l_2"]);
    await removeAll(ROBIN);

    await expect(lead()).resolves.toMatchObject({
      editedEmail: null,
      messages: DRAFTS,
      siteEmail: SAM_EMAIL,
    });
    await expect(lead("l_2")).resolves.toMatchObject({
      editedEmail: `x${EMAIL}`,
      siteEmail: null,
    });
    await expect(removal().list(ROBIN)).resolves.toEqual([]);
  });
});

describe("the addresses stored beside one person on D1", () => {
  const ON_LEAD = [
    "https://linkedin.com/in/typed-example",
    "https://x.com/typed_example",
    "info@acme.example",
    SAM_LINK,
    "https://linkedin.com/in/sam-member",
    "https://x.com/sam_example",
    SAM_EMAIL,
    "https://x.com/kim_example",
  ];

  async function shownBy(id: string, leadIds?: string[]): Promise<string[]> {
    const rows = await removal().list(ROBIN, leadIds);
    return rows.filter((row) => row.id === id).flatMap(({ addresses }) => addresses);
  }

  beforeEach(async () => {
    await seedPerson(d1.client, "sam", {
      email: SAM_EMAIL,
      linkedinUrl: "https://linkedin.com/in/sam-member",
      profileUrl: SAM_LINK,
      xUrl: "https://x.com/sam_example",
    });
    await seedPerson(d1.client, "kim", { profileUrl: "https://x.com/kim_example" });
    await d1.client.lead.update({
      data: {
        contactPersonId: "kim",
        editedLinkedinUrl: "https://linkedin.com/in/typed-example",
        editedXUrl: "https://x.com/typed_example",
        personId: "sam",
        personKey: SAM_LINK,
        siteEmail: "info@acme.example",
      },
      where: { id: "l_1" },
    });
  });

  it.each<[string, MessageData, string[]]>([
    [
      "an answer, with where it asks for replies",
      { ...EMAIL_FROM_SAM, sendTo: "robin@home.example", sentFrom: EMAIL },
      ["robin@home.example", EMAIL],
    ],
    [
      "a message, without the customer's own mailbox",
      { ...TO_ROBIN, personId: "ACoAAOther", sentFrom: "own@customer.test" },
      [LINK, "ACoAAOther"],
    ],
    [
      "a message, with the addresses tried before it",
      {
        ...EMAIL_TO_ROBIN,
        bounces: [bounceOf("robin@old.example")],
        lostPresses: [pressTo("robin@older.example"), pressTo(OLD_LINK, "ACoAAOlder")],
      },
      [EMAIL, "robin@old.example", "robin@older.example", OLD_LINK, "ACoAAOlder"],
    ],
    [
      "a message that replaced one to them, with its own address and every other",
      {
        ...TO_ROBIN,
        bounces: [bounceOf("https://linkedin.com/in/robin-oldest")],
        lostPresses: [pressTo(OLD_LINK, MEMBER), pressTo(SAM_LINK, SAM_MEMBER)],
        personId: "ACoAANew",
        sendTo: "https://linkedin.com/in/robin-new",
      },
      [
        "https://linkedin.com/in/robin-new",
        "ACoAANew",
        "https://linkedin.com/in/robin-oldest",
        OLD_LINK,
        MEMBER,
        SAM_LINK,
        SAM_MEMBER,
      ],
    ],
  ])("are everything on the lead and on %s", async (_name, data, addresses) => {
    await seedMessage("m_1", { text: '{"sendTo":"robin@text.example"}', ...data });

    await expect(shownBy("m_1")).resolves.toHaveLength(addresses.length + 1 + ON_LEAD.length);
    expect(new Set(await shownBy("m_1"))).toEqual(new Set([...addresses, SAM_LINK, ...ON_LEAD]));
  });

  it("are everything on a connection", async () => {
    await seedConnection("c_1", { address: OLD_LINK, personId: MEMBER });

    await expect(shownBy("c_1")).resolves.toEqual([OLD_LINK, MEMBER, SAM_LINK, ...ON_LEAD]);
  });

  it("are everything on the leads that go, also what matches nothing that was given", async () => {
    await seedMessage("to", {
      bounces: [bounceOf("robin@old.example")],
      sendTo: "robin@home.example",
    });
    await seedMessage("from", { ...EMAIL_FROM_SAM, sentFrom: "robin@work.example" });
    await seedConnection("c_1", { address: OLD_LINK, personId: "ACoAAOther" });
    await expect(removal().list(ROBIN)).resolves.toEqual([]);

    const rows = await removal().list(ROBIN, ["l_1"]);

    expect(rows.map(({ id, kind }) => `${kind} ${id}`).toSorted()).toEqual([
      "other c_1",
      "other from",
      "other l_1",
      "other to",
    ]);
    expect(rows.flatMap(({ addresses }) => addresses)).toEqual(
      expect.arrayContaining([
        ...["robin@old.example", "robin@home.example", "robin@work.example"],
        ...[OLD_LINK, "ACoAAOther", ...ON_LEAD],
      ]),
    );
    const before = await everything();
    await removeAll(ROBIN);
    await expect(everything()).resolves.toEqual(before);
  });

  it("are not the post that a comment on a lead that goes is under", async () => {
    await seedMessage("m_1", {
      channel: "reply",
      sendTo: "https://linkedin.com/feed/update/urn:li:activity:71",
    });

    await expect(shownBy("m_1", ["l_1"])).resolves.toEqual([SAM_LINK, ...ON_LEAD]);
  });

  it("are the links of a person record with their email, with and without a lead", async () => {
    await d1.client.person.update({ data: { email: "ROBIN@acme.example" }, where: { id: "sam" } });
    await d1.client.lead.update({ data: { contactPersonId: "sam" }, where: { id: "l_2" } });
    await seedPerson(d1.client, "alone", {
      email: EMAIL,
      linkedinUrl: LINK,
      profileUrl: "https://x.com/robin_alone",
    });

    const rows = await removal().list(ROBIN);

    expect(rows.map(({ id, kind }) => `${kind} ${id}`).toSorted()).toEqual([
      "other alone",
      "other l_1",
      "other l_2",
      "other sam",
    ]);
    await expect(shownBy("alone")).resolves.toEqual(["https://x.com/robin_alone", LINK, EMAIL]);
    await expect(shownBy("l_2")).resolves.toContain(SAM_LINK);
    const before = await everything();
    await removeAll(ROBIN);
    await expect(everything()).resolves.toEqual(before);
    await expect(d1.client.person.count()).resolves.toBe(3);
  });

  it("come with what was typed beside an address that is taken off", async () => {
    await d1.client.lead.update({
      data: {
        editedCompany: "Acme",
        editedEmail: EMAIL,
        editedName: "Robin Example",
        editedPosition: "CFO",
      },
      where: { id: "l_1" },
    });
    await seedMessage("m_1", EMAIL_TO_ROBIN);

    const rows = await removal().list(ROBIN);

    expect(rows.map(({ kind, typed }) => ({ kind, typed }))).toEqual([
      { kind: "message", typed: [] },
      { kind: "typed_email", typed: ["Robin Example", "CFO", "Acme"] },
    ]);
  });
});
