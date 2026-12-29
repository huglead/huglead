import type { LeadMessageState, LeadStatus } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type LeadMessage,
  LeadMessageRepository,
  type NewPress,
  type PressedMessage,
  type ReceivedMessage,
  type SentFacts,
} from "../../src/repositories/lead-message.repository.js";
import { seedLead, seedOrganization, seedProduct, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-12-28T12:00:00.000Z");
const NO_IDS: SentFacts = {
  messageId: null,
  sentFrom: null,
  threadId: null,
  unipileMessageId: null,
};
const IDS: SentFacts = {
  messageId: "<1@mail.example>",
  sentFrom: "ada@example.com",
  threadId: "thread_1",
  unipileMessageId: "email_1",
};

const PRESS: NewPress = {
  after: null,
  channel: "email",
  id: "m_1",
  kind: "first",
  leadId: "l_1",
  occurredAt: NOW,
  organizationId: "o_1",
  pressId: "press_1",
  sendTo: "tobin@example.com",
  sendingAccountId: "a_1",
  subject: "Hello",
  text: "Hi Tobin",
  userId: "u_1",
};

const RECEIVED: ReceivedMessage = {
  attachmentCount: 2,
  channel: "email",
  id: "m_in",
  isAutomatic: true,
  leadId: "l_1",
  messageId: "<2@mail.example>",
  occurredAt: NOW,
  organizationId: "o_1",
  sendTo: "office@example.com",
  sendingAccountId: "a_1",
  sentFrom: "tobin@example.com",
  subject: "Re: Hello",
  text: "Away until Monday",
  threadId: "thread_1",
  unipileMessageId: "email_2",
};

function minutesAfter(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * 60_000);
}

function messages(): LeadMessageRepository {
  return new LeadMessageRepository(d1.client);
}

async function seedAccount(
  data: Partial<Prisma.SendingAccountUncheckedCreateInput> = {},
): Promise<void> {
  const id = data.id ?? "a_1";
  await d1.client.sendingAccount.create({
    data: {
      id,
      attemptedAt: NOW,
      connectedAt: NOW,
      kind: "email",
      organizationId: "o_1",
      state: `state_${id}`,
      unipileAccountId: `acc_${id}`,
      userId: "u_1",
      ...data,
    },
  });
}

async function stored(): Promise<LeadMessage> {
  const message = await messages().findFirstTo({ channel: "email", leadId: "l_1" });

  if (message === null) {
    throw new Error("No message");
  }

  return message;
}

async function inState(
  state: LeadMessageState,
  data: Prisma.LeadMessageUncheckedUpdateInput = {},
): Promise<PressedMessage> {
  await messages().claimFirst(PRESS);
  const { id } = await stored();
  await d1.client.leadMessage.update({ where: { id }, data: { state, ...data } });

  return { id, pressId: PRESS.pressId };
}

beforeEach(async () => {
  await seedOrganization(d1.client, "o_1");
  await seedUser(d1.client, "u_1");
  await seedProduct(d1.client, "p_1", "o_1");
  await seedLead(
    d1.client,
    "l_1",
    { organizationId: "o_1", productId: "p_1" },
    { status: "ready" },
  );
  await seedAccount();
});

describe("claiming the first message of a lead", () => {
  it("gives it to one of many presses at the same moment", async () => {
    const claimed = await Promise.all(
      Array.from({ length: 8 }, async (_, press) =>
        messages().claimFirst({
          ...PRESS,
          id: `m_${String(press)}`,
          pressId: `press_${String(press)}`,
        }),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(stored()).resolves.toMatchObject({
      channel: "email",
      direction: "outgoing",
      kind: "first",
      occurredAt: NOW,
      pressId: `press_${String(claimed.indexOf(true))}`,
      sendTo: "tobin@example.com",
      sendingAccount: { id: "a_1", unipileAccountId: "acc_a_1", userId: "u_1" },
      state: "sending",
      subject: "Hello",
      text: "Hi Tobin",
    });
  });

  it("gives a failed one to one of many presses that saw it fail", async () => {
    await inState("failed", { failure: "refused" });

    const claimed = await Promise.all(
      Array.from({ length: 8 }, async (_, press) =>
        messages().claimFirst({ ...PRESS, after: "press_1", pressId: `again_${String(press)}` }),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(stored()).resolves.toMatchObject({ failure: null, state: "sending" });
  });

  it.each<[LeadMessageState, boolean]>([
    ["sending", false],
    ["sent", false],
    ["failed", true],
    ["unconfirmed", false],
    ["not_found", true],
    ["unchecked", false],
    ["bounced", false],
  ])("lets a press after %s have it: %s", async (state, expected) => {
    await inState(state);

    await expect(
      messages().claimFirst({ ...PRESS, after: "press_1", pressId: "press_2" }),
    ).resolves.toBe(expected);
  });

  it("gives a bounced one back only for another address", async () => {
    await inState("bounced", { ...IDS, recordedAt: NOW });
    const again = { ...PRESS, after: "press_1", pressId: "press_2" };

    await expect(messages().claimFirst({ ...again, sendTo: "TOBIN@example.com" })).resolves.toBe(
      false,
    );
    await expect(messages().claimFirst({ ...again, sendTo: "t@example.com" })).resolves.toBe(true);
    await expect(stored()).resolves.toMatchObject({
      ...NO_IDS,
      recordedAt: null,
      sendTo: "t@example.com",
    });
  });

  it("never gives it to a press that saw an older state", async () => {
    await inState("failed");

    await expect(messages().claimFirst({ ...PRESS, pressId: "press_2" })).resolves.toBe(false);
    await expect(
      messages().claimFirst({ ...PRESS, after: "press_0", pressId: "press_2" }),
    ).resolves.toBe(false);
  });

  it.each<[string, Prisma.SendingAccountUncheckedUpdateInput]>([
    ["signed out", { status: "disconnected" }],
    ["disconnected", { connectedAt: null, removedAt: NOW }],
    ["never connected", { connectedAt: null }],
    ["another member's", { userId: null }],
    ["another organization's", { organizationId: null }],
  ])("refuses an account that is %s", async (_why, data) => {
    await d1.client.sendingAccount.update({ where: { id: "a_1" }, data });

    await expect(messages().claimFirst(PRESS)).resolves.toBe(false);
  });

  it.each<[LeadStatus, boolean]>([
    ["new", false],
    ["hidden", false],
    ["ready", true],
    ["contacted", true],
    ["replied", true],
    ["meeting", true],
    ["won", false],
    ["rejected", false],
  ])("lets a lead that is %s be written to: %s", async (status, expected) => {
    await d1.client.lead.update({ where: { id: "l_1" }, data: { status } });

    await expect(messages().claimFirst(PRESS)).resolves.toBe(expected);
  });

  it("refuses a lead that was already written to by email, and not one written to elsewhere", async () => {
    const sentBy = async (sentChannel: "direct" | "email") =>
      d1.client.lead.update({ where: { id: "l_1" }, data: { sentChannel, sentText: "Hi" } });

    await sentBy("email");
    await expect(messages().claimFirst(PRESS)).resolves.toBe(false);
    await sentBy("direct");
    await expect(messages().claimFirst(PRESS)).resolves.toBe(true);
  });
});

describe("what became of a press", () => {
  it("is saved for that press alone", async () => {
    const { id } = await inState("sending");
    const older = { id, pressId: "press_0" };

    await expect(messages().markSent(older, IDS)).resolves.toBe(false);
    await messages().markFailed(older, "refused");
    await messages().markUnsure(older, "unconfirmed");
    await messages().saveFacts(older, IDS);
    await expect(messages().markRecorded(older, NOW)).resolves.toBe(false);

    await expect(stored()).resolves.toMatchObject({
      ...NO_IDS,
      failure: null,
      recordedAt: null,
      state: "sending",
    });
  });

  it.each<LeadMessageState>(["sending", "unconfirmed", "not_found", "unchecked"])(
    "turns from %s to sent once",
    async (state) => {
      const press = await inState(state, { unsureSince: NOW });

      await expect(messages().markSent(press, IDS)).resolves.toBe(true);
      await expect(messages().markSent(press, NO_IDS)).resolves.toBe(false);
      await expect(stored()).resolves.toMatchObject({ ...IDS, state: "sent", unsureSince: null });
    },
  );

  it.each<LeadMessageState>(["sent", "failed", "bounced"])(
    "stays %s when a late look says otherwise",
    async (state) => {
      const press = await inState(state);

      await messages().markUnsure(press, "not_found");
      await messages().markFailed(press, "refused");

      await expect(stored()).resolves.toMatchObject({ failure: null, state });
    },
  );

  it("remembers the first press nobody knows the result of, through a second one", async () => {
    const press = await inState("sending");
    await messages().markUnsure(press, "unconfirmed");
    await messages().markUnsure(press, "not_found");
    await messages().claimFirst({
      ...PRESS,
      after: "press_1",
      occurredAt: minutesAfter(20),
      pressId: "press_2",
    });

    await expect(stored()).resolves.toMatchObject({ state: "sending", unsureSince: NOW });
    await messages().markFailed({ id: press.id, pressId: "press_2" }, "refused");
    await expect(stored()).resolves.toMatchObject({
      failure: "refused",
      occurredAt: minutesAfter(20),
      state: "not_found",
      unsureSince: NOW,
    });
  });

  it("is failed when nothing before it was uncertain", async () => {
    await messages().markFailed(await inState("sending"), "limit_reached");

    await expect(stored()).resolves.toMatchObject({ failure: "limit_reached", state: "failed" });
  });

  it.each<LeadMessageState>(["sent", "sending", "unconfirmed", "not_found", "unchecked"])(
    "can bounce when it is %s, and is then settled",
    async (state) => {
      const press = await inState(state, { unsureSince: NOW });

      await messages().markBounced(press, "wrong_address");
      await messages().markBounced(press, "came_back");
      await expect(messages().markSent(press, IDS)).resolves.toBe(false);
      await messages().markUnsure(press, "not_found");

      await expect(stored()).resolves.toMatchObject({
        failure: "wrong_address",
        state: "bounced",
        unsureSince: null,
      });
    },
  );

  it("counts as recorded only while it is sent, until that is forgotten", async () => {
    const press = await inState("sent");
    await expect(messages().markRecorded(press, NOW)).resolves.toBe(true);
    await messages().markBounced(press, "came_back");
    await expect(messages().markRecorded(press, minutesAfter(1))).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject({ recordedAt: NOW });

    await messages().forgetRecorded({ id: press.id, pressId: "press_0" });
    await expect(stored()).resolves.toMatchObject({ recordedAt: NOW });
    await messages().forgetRecorded(press);
    await expect(stored()).resolves.toMatchObject({ recordedAt: null });
  });

  it("can't bounce when it never went out", async () => {
    await messages().markBounced(await inState("failed"), "came_back");
    await expect(stored()).resolves.toMatchObject({ state: "failed" });
  });
});

describe("an email that was looked up", () => {
  const FOUND = ["1@mail.example", "<1@mail.example>"];

  async function anotherEmail(data: Partial<Prisma.LeadMessageUncheckedCreateInput>) {
    await d1.client.leadMessage.create({
      data: {
        ...PRESS,
        ...IDS,
        after: undefined,
        userId: undefined,
        direction: "outgoing",
        id: "m_other",
        kind: "answer",
        pressId: "press_other",
        state: "sent",
        ...data,
      },
    });
  }

  it("is sent when no other message of the account holds it", async () => {
    const press = { ...(await inState("unconfirmed")), sendingAccountId: "a_1" };
    await anotherEmail({ messageId: null, unipileMessageId: null });

    await expect(messages().isHeldByAnother(press, { ...IDS, messageIds: FOUND })).resolves.toBe(
      false,
    );
    await expect(messages().markFound(press, IDS, FOUND)).resolves.toBe(true);
    await expect(messages().markFound(press, IDS, FOUND)).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject({ ...IDS, state: "sent" });
  });

  it.each([
    { name: "its Message-ID", data: { unipileMessageId: null } },
    { name: "its Message-ID in brackets", data: { messageId: FOUND[0], unipileMessageId: null } },
    { name: "its id at Unipile", data: { messageId: null } },
  ])("belongs to the message that holds $name", async ({ data }) => {
    const press = { ...(await inState("unconfirmed")), sendingAccountId: "a_1" };
    await anotherEmail(data);

    await expect(messages().isHeldByAnother(press, { ...IDS, messageIds: FOUND })).resolves.toBe(
      true,
    );
    await expect(messages().markFound(press, IDS, FOUND)).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject({ messageId: null, state: "unconfirmed" });
  });

  it("goes to one of two messages that are looked for at the same moment", async () => {
    const first = { ...(await inState("unconfirmed")), sendingAccountId: "a_1" };
    await anotherEmail({ ...NO_IDS, state: "unconfirmed" });
    const other = { id: "m_other", pressId: "press_other", sendingAccountId: "a_1" };

    const found = await Promise.all(
      [first, other].map(async (press) => messages().markFound(press, IDS, FOUND)),
    );

    expect(found.filter(Boolean)).toHaveLength(1);
  });

  it("is told apart from other emails when it has no id at all", async () => {
    const press = { ...(await inState("unconfirmed")), sendingAccountId: "a_1" };
    await anotherEmail(NO_IDS);
    const nothing = { messageIds: [], unipileMessageId: null };

    await expect(messages().isHeldByAnother(press, nothing)).resolves.toBe(false);
    await expect(messages().markFound(press, NO_IDS, [])).resolves.toBe(true);
  });
});

describe("what a lead answered", () => {
  it("is stored once, however often and at once it comes", async () => {
    await Promise.all(
      Array.from({ length: 4 }, async (_, time) =>
        messages().saveReceived({ ...RECEIVED, unipileMessageId: `email_${String(time)}` }),
      ),
    );

    const stored = await messages().listByLead(RECEIVED);
    expect(stored).toMatchObject([
      {
        ...RECEIVED,
        direction: "incoming",
        kind: "answer",
        pressId: RECEIVED.id,
        state: "received",
        unipileMessageId: expect.stringMatching(/^email_\d$/u),
      },
    ]);
    await expect(messages().findFirstTo(RECEIVED)).resolves.toBeNull();

    await messages().saveMovedId(RECEIVED.id, "email_moved");
    await expect(messages().findById(RECEIVED.id)).resolves.toMatchObject({
      messageId: RECEIVED.messageId,
      unipileMessageId: "email_moved",
    });
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "was disconnected",
      async () =>
        d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } }),
    ],
    [
      "belongs to another organization",
      async () => d1.client.sendingAccount.updateMany({ data: { organizationId: null } }),
    ],
    ["wrote to a lead that is gone", async () => d1.client.lead.deleteMany()],
  ])("is dropped when the account %s", async (_why, change) => {
    await change();
    await messages().saveReceived(RECEIVED);

    await expect(d1.client.leadMessage.count()).resolves.toBe(0);
  });
});

describe("the messages an account may get an answer to", () => {
  it("are what it sent, while it is connected", async () => {
    await inState("sent", IDS);
    await messages().saveReceived(RECEIVED);

    await expect(messages().listAnswerable("acc_a_1")).resolves.toEqual([
      {
        channel: "email",
        id: "m_1",
        kind: "first",
        leadId: "l_1",
        messageId: IDS.messageId,
        occurredAt: NOW,
        sendTo: PRESS.sendTo,
        sendingAccount: { name: null, providerUserId: null },
        sentFrom: IDS.sentFrom,
        subject: PRESS.subject,
        threadId: IDS.threadId,
      },
    ]);
    await expect(messages().listAnswerable("acc_other")).resolves.toEqual([]);

    await d1.client.leadMessage.updateMany({ data: { state: "failed" } });
    await expect(messages().listAnswerable("acc_a_1")).resolves.toEqual([]);

    await d1.client.leadMessage.updateMany({ data: { state: "sent" } });
    await d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } });
    await expect(messages().listAnswerable("acc_a_1")).resolves.toEqual([]);
  });
});

describe("claiming an answer", () => {
  const ANSWER = { ...PRESS, id: "m_answer", kind: "answer" as const, pressId: "press_answer" };

  it("gives it to one of many presses with the same id", async () => {
    const claimed = await Promise.all(
      Array.from({ length: 6 }, async (_, press) =>
        messages().claimAnswer({ ...ANSWER, pressId: `press_${String(press)}` }),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(messages().findById(ANSWER.id)).resolves.toMatchObject({
      direction: "outgoing",
      kind: "answer",
      pressId: `press_${String(claimed.indexOf(true))}`,
      state: "sending",
    });
  });

  it.each<[LeadMessageState, boolean]>([
    ["sending", false],
    ["unconfirmed", false],
    ["unchecked", false],
    ["not_found", true],
    ["failed", true],
    ["sent", true],
    ["bounced", true],
  ])("while the one before it is %s: %s", async (state, expected) => {
    await messages().claimAnswer(ANSWER);
    await d1.client.leadMessage.updateMany({ data: { state } });

    await expect(messages().claimAnswer({ ...ANSWER, id: "m_next" })).resolves.toBe(expected);
    await expect(messages().claimAnswer(ANSWER)).resolves.toBe(false);
  });

  it("isn't held up by the first message", async () => {
    await inState("unconfirmed");
    await expect(messages().claimAnswer(ANSWER)).resolves.toBe(true);
  });

  it("refuses an account that is gone, and a lead of another organization", async () => {
    await expect(messages().claimAnswer({ ...ANSWER, organizationId: "o_2" })).resolves.toBe(false);
    await d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } });
    await expect(messages().claimAnswer(ANSWER)).resolves.toBe(false);
  });
});

describe("the messages of an account that may bounce", () => {
  it("are found by their Message-ID, and the recent ones without any", async () => {
    await inState("sent", { messageId: IDS.messageId });
    const find = async (messageId: string, unipileAccountId = "acc_a_1") =>
      messages().listBounceable({
        messageIds: [messageId],
        unipileAccountId,
        withoutIdSince: minutesAfter(-1),
      });

    await expect(find("<1@mail.example>")).resolves.toMatchObject([{ leadId: "l_1" }]);
    await expect(find("<2@mail.example>")).resolves.toEqual([]);
    await expect(find("<1@mail.example>", "acc_other")).resolves.toEqual([]);

    await d1.client.leadMessage.updateMany({ data: { messageId: null } });
    await expect(find("<2@mail.example>")).resolves.toMatchObject([{ leadId: "l_1" }]);

    await d1.client.leadMessage.updateMany({ data: { occurredAt: minutesAfter(-2) } });
    await expect(find("<2@mail.example>")).resolves.toEqual([]);
  });

  it("outlive the account, and go with the lead", async () => {
    const { id } = await inState("sent");
    await expect(messages().findById(id)).resolves.toMatchObject({
      sendingAccount: { id: "a_1", unipileAccountId: "acc_a_1", userId: "u_1" },
      state: "sent",
    });
    await d1.client.sendingAccount.delete({ where: { id: "a_1" } });

    await expect(
      messages().listByLead({ leadId: "l_1", organizationId: "o_1" }),
    ).resolves.toMatchObject([{ sendingAccount: null, state: "sent" }]);
    await expect(messages().listByLead({ leadId: "l_1", organizationId: "o_2" })).resolves.toEqual(
      [],
    );

    await d1.client.lead.delete({ where: { id: "l_1" } });
    await expect(messages().findById(id)).resolves.toBeNull();
  });
});
