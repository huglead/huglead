import type { LeadMessageState, LeadStatus } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type LeadMessage,
  LeadMessageRepository,
  type NewPress,
  type PressedMessage,
  type ProviderIds,
} from "../../src/repositories/lead-message.repository.js";
import { seedLead, seedOrganization, seedProduct, seedUser } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const NOW = new Date("2026-12-28T12:00:00.000Z");
const NO_IDS: ProviderIds = { messageId: null, threadId: null, unipileMessageId: null };
const IDS: ProviderIds = {
  messageId: "<1@mail.example>",
  threadId: "thread_1",
  unipileMessageId: "email_1",
};

const PRESS: NewPress = {
  after: null,
  channel: "email",
  id: "m_1",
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
    await messages().saveIds(older, IDS);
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

      await messages().markBounced(press);
      await expect(messages().markSent(press, IDS)).resolves.toBe(false);
      await messages().markUnsure(press, "not_found");

      await expect(stored()).resolves.toMatchObject({ state: "bounced", unsureSince: null });
    },
  );

  it("counts as recorded only while it is sent, until that is forgotten", async () => {
    const press = await inState("sent");
    await expect(messages().markRecorded(press, NOW)).resolves.toBe(true);
    await messages().markBounced(press);
    await expect(messages().markRecorded(press, minutesAfter(1))).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject({ recordedAt: NOW });

    await messages().forgetRecorded({ id: press.id, pressId: "press_0" });
    await expect(stored()).resolves.toMatchObject({ recordedAt: NOW });
    await messages().forgetRecorded(press);
    await expect(stored()).resolves.toMatchObject({ recordedAt: null });
  });

  it("can't bounce when it never went out", async () => {
    await messages().markBounced(await inState("failed"));
    await expect(stored()).resolves.toMatchObject({ state: "failed" });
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
