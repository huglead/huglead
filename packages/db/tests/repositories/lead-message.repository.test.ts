import type { LeadMessageState, LeadStatus } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type AccountIdentity,
  type AnswerSearch,
  type FoundPress,
  type LeadMessage,
  LeadMessageRepository,
  type LostPress,
  type NewAnswer,
  type NewPress,
  type NewStepMessage,
  type ReceivedMessage,
  type SentFacts,
} from "../../src/repositories/lead-message.repository.js";
import { LeadRepository } from "../../src/repositories/lead.repository.js";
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
  leadStepId: null,
  lostPresses: [],
  occurredAt: NOW,
  organizationId: "o_1",
  isElsewhere: false,
  personId: null,
  pressId: "press_1",
  providerUserId: "ada",
  sendTo: "tobin@example.com",
  sendingAccountId: "a_1",
  sequenceFreeSince: new Date("2026-12-28T11:40:00.000Z"),
  subject: "Hello",
  text: "Hi Tobin",
  unsureSince: null,
  userId: "u_1",
};

const LOST: LostPress = {
  personId: "p_1",
  sendTo: "t@example.com",
  since: NOW,
  subject: "Hi",
  text: "Hello",
  until: NOW,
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
): Promise<LeadMessage> {
  await messages().claimFirst(PRESS);
  const { id } = await stored();
  await d1.client.leadMessage.update({ where: { id }, data: { state, ...data } });

  return stored();
}

async function seedSequence(senderId: string): Promise<void> {
  const { id: changeId } = await d1.client.sequenceChange.create({
    data: { campaignId: "p_1", steps: [], template: "blank" },
  });
  await d1.client.campaignSequence.create({
    data: { campaignId: "p_1", changeId, senderId, status: "running" },
  });
}

function pressAfter(state: LeadMessageState, change: Partial<NewPress> = {}): NewPress {
  return { ...PRESS, after: { pressId: "press_1", state }, pressId: "press_2", ...change };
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
      providerUserId: "ada",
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
        messages().claimFirst(pressAfter("failed", { pressId: `again_${String(press)}` })),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(stored()).resolves.toMatchObject({ failure: null, state: "sending" });
  });

  it("remembers who pressed last", async () => {
    await inState("failed");
    await seedAccount({ id: "a_2", kind: "linkedin" });
    const press = pressAfter("failed", { providerUserId: "grace", sendingAccountId: "a_2" });
    await messages().claimFirst(press);

    await expect(stored()).resolves.toMatchObject({
      providerUserId: "grace",
      sendingAccountId: "a_2",
    });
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

    await expect(messages().claimFirst(pressAfter(state))).resolves.toBe(expected);
  });

  it("gives a bounced one back only for another address", async () => {
    await inState("bounced", { ...IDS, recordedAt: NOW });
    const pressTo = async (sendTo: string) =>
      messages().claimFirst(pressAfter("bounced", { sendTo }));

    await expect(pressTo("TOBIN@example.com")).resolves.toBe(false);
    await expect(pressTo("t@example.com")).resolves.toBe(true);
    await expect(stored()).resolves.toMatchObject({
      ...NO_IDS,
      recordedAt: null,
      sendTo: "t@example.com",
    });
  });

  it.each<[string, Partial<NewPress>, LeadMessageState, boolean]>([
    ["a comment on another post", { isElsewhere: true }, "unchecked", true],
    ["a comment on the same post", {}, "unchecked", false],
    ["a comment on another post", { isElsewhere: true }, "unconfirmed", false],
    ["a comment on another post", { isElsewhere: true }, "sent", false],
    ["an email", { channel: "email", isElsewhere: true }, "unchecked", false],
  ])("lets %s, %j, after %s have it: %s", async (_what, change, state, expected) => {
    const press: NewPress = { ...PRESS, channel: "reply", ...change };
    await messages().claimFirst({ ...press, isElsewhere: false });
    await d1.client.leadMessage.updateMany({ data: { state } });

    await expect(
      messages().claimFirst({
        ...press,
        after: { pressId: PRESS.pressId, state },
        lostPresses: [LOST],
        pressId: "press_2",
      }),
    ).resolves.toBe(expected);
  });

  it("never gives it to a press that saw an older state", async () => {
    await inState("failed");

    await expect(messages().claimFirst({ ...PRESS, pressId: "press_2" })).resolves.toBe(false);
    await expect(
      messages().claimFirst(
        pressAfter("failed", { after: { pressId: "press_0", state: "failed" } }),
      ),
    ).resolves.toBe(false);
    await expect(messages().claimFirst(pressAfter("sending"))).resolves.toBe(false);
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

describe("whether somebody approached a lead whose message is sent again", () => {
  const isApproached = async () => new LeadRepository(d1.client).isApproached("l_1");

  it.each<{
    change?: Partial<NewPress>;
    expected: boolean;
    state: LeadMessageState;
    what: string;
  }>([
    { expected: true, state: "bounced", what: "an email" },
    { change: { channel: "reply" }, expected: true, state: "unchecked", what: "a comment" },
    {
      change: { channel: "direct", kind: "request" },
      expected: true,
      state: "unchecked",
      what: "a connection request",
    },
    { expected: false, state: "failed", what: "an email" },
    { expected: false, state: "not_found", what: "an email" },
  ])("is $expected after $what that was $state, when the retry fails", async (row) => {
    const { change, expected, state } = row;
    const press: NewPress = { ...PRESS, ...change };
    const retry: NewPress = {
      ...press,
      after: { pressId: press.pressId, state },
      isElsewhere: true,
      pressId: "press_2",
      sendTo: "https://linkedin.com/in/robin",
    };
    await messages().claimFirst(press);
    await d1.client.leadMessage.updateMany({ data: { state } });

    await expect(messages().claimFirst(retry)).resolves.toBe(true);
    await messages().markFailed(retry, "refused");

    await expect(isApproached()).resolves.toBe(expected);
  });

  it("is false when a press was refused meanwhile and the message isn't found", async () => {
    const press = await inState("unchecked");
    await expect(messages().claimFirst(pressAfter("unchecked"))).resolves.toBe(false);
    await expect(isApproached()).resolves.toBe(true);

    await messages().markUnsure(press, "not_found");

    await expect(isApproached()).resolves.toBe(false);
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
    const { unsureSince } = await stored();
    expect(unsureSince).toEqual(NOW);
    await messages().claimFirst(
      pressAfter("not_found", { occurredAt: minutesAfter(20), unsureSince }),
    );

    await expect(stored()).resolves.toMatchObject({ state: "sending", unsureSince: NOW });
    await messages().markFailed({ id: press.id, pressId: "press_2" }, "refused");
    await expect(stored()).resolves.toMatchObject({
      failure: "refused",
      occurredAt: minutesAfter(20),
      state: "not_found",
      unsureSince: NOW,
    });
  });

  it("remembers one to another address too, which the second one never settles", async () => {
    await inState("not_found", { unsureSince: NOW });
    await messages().claimFirst(pressAfter("not_found", { lostPresses: [LOST] }));
    await messages().markFailed({ id: PRESS.id, pressId: "press_2" }, "refused");
    await expect(stored()).resolves.toMatchObject({
      lostPresses: [LOST],
      state: "not_found",
      unsureSince: null,
    });

    for (const state of ["unchecked", "not_found"] as const) {
      await messages().markUnsure({ id: PRESS.id, pressId: "press_2" }, state);
      await expect(stored()).resolves.toMatchObject({ state, unsureSince: null });
    }

    await messages().claimFirst({
      ...pressAfter("not_found", { lostPresses: [LOST], pressId: "press_3" }),
      after: { pressId: "press_2", state: "not_found" },
      occurredAt: minutesAfter(5),
    });
    await messages().markUnsure({ id: PRESS.id, pressId: "press_3" }, "unconfirmed");
    await expect(stored()).resolves.toMatchObject({
      lostPresses: [LOST],
      unsureSince: minutesAfter(5),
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

  it.each(["came_back", "wrong_address"] as const)(
    "is unclear after one that %s only for the lost ones, and then is what it was",
    async (failure) => {
      await inState("not_found");
      await messages().claimFirst(pressAfter("not_found", { lostPresses: [LOST] }));
      const press = await stored();
      await messages().markBounced(press, failure);
      const before = await stored();

      for (const late of ["unconfirmed", "not_found"] as const) {
        await messages().markUnsure(press, late);
        await expect(stored()).resolves.toEqual(before);
      }

      await messages().markUnsure(press, "unchecked");
      await expect(messages().markSent(press, IDS)).resolves.toBe(false);
      await expect(stored()).resolves.toMatchObject({
        failure,
        lostPresses: [LOST],
        state: "unchecked",
        unsureSince: null,
      });

      await messages().markUnsure(press, "unchecked");
      await messages().markUnsure(press, "not_found");
      await expect(stored()).resolves.toEqual({ ...before, updatedAt: expect.any(Date) });
    },
  );

  it("remembers every address it came back from, and no other", async () => {
    const first = { failure: "came_back", sendTo: "tobin@example.com" } as const;
    await inState("bounced", { ...first, bounces: [] });
    await messages().claimFirst(pressAfter("bounced", { sendTo: "t.new@example.com" }));
    await expect(stored()).resolves.toMatchObject({ bounces: [first], failure: null });

    const second = { failure: "wrong_address", sendTo: "t.new@example.com" } as const;
    const again = {
      ...pressAfter("bounced"),
      after: { pressId: "press_2", state: "bounced" },
    } as const;
    await messages().markBounced({ id: again.id, pressId: "press_2" }, second.failure);
    await messages().claimFirst({ ...again, pressId: "press_3", sendTo: "tobin@work.example" });
    await expect(stored()).resolves.toMatchObject({ bounces: [first, second] });

    await messages().markFailed({ id: again.id, pressId: "press_3" }, "refused");
    const last = { pressId: "press_3", state: "failed" } as const;
    await messages().claimFirst({ ...again, after: last, pressId: "press_4" });
    await expect(stored()).resolves.toMatchObject({ bounces: [first, second], state: "sending" });
  });

  it("stays bounced when there is nothing to look for", async () => {
    const press = await inState("bounced", { failure: "came_back" });
    await messages().markUnsure(press, "unchecked");
    await expect(stored()).resolves.toMatchObject({ failure: "came_back", state: "bounced" });
  });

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

describe("an earlier press that is looked for before another", () => {
  it("takes the place of the last one, which stays lost", async () => {
    const last = await inState("unchecked", { failure: "unavailable" });
    const { personId, sendTo, subject, text } = last;
    const until = minutesAfter(10);
    const stillLost = [{ personId, sendTo, since: minutesAfter(5), subject, text, until }];

    await expect(messages().bringBack(last, LOST, stillLost)).resolves.toBe(true);
    const { since, until: _until, ...press } = LOST;
    await expect(stored()).resolves.toMatchObject({
      ...press,
      failure: null,
      lostPresses: stillLost,
      pressId: last.pressId,
      state: "unchecked",
      unsureSince: since,
    });
  });

  it.each<[string, (last: LeadMessage) => LeadMessage]>([
    ["pressed again", (last) => ({ ...last, pressId: "press_0" })],
    ["settled", (last) => ({ ...last, state: "sending" })],
  ])("doesn't when the last one was %s since", async (_what, asSeen) => {
    const last = await inState("unchecked");

    await expect(messages().bringBack(asSeen(last), LOST, [])).resolves.toBe(false);
    await expect(stored()).resolves.toEqual(last);
  });
});

describe("an email that was looked up", () => {
  const FORMS = ["1@mail.example", "<1@mail.example>"];
  const ACCOUNT: AccountIdentity = { id: "a_1", providerUserId: "ada" };
  const HELD = { ...IDS, account: ACCOUNT, messageIds: FORMS };
  const FOUND: FoundPress = {
    account: ACCOUNT,
    facts: IDS,
    messageIds: FORMS,
    press: LOST,
    stillLost: [],
  };

  async function anotherEmail(data: Partial<Prisma.LeadMessageUncheckedCreateInput>) {
    const {
      after: _after,
      isElsewhere: _isElsewhere,
      lostPresses: _lostPresses,
      sequenceFreeSince: _sequenceFreeSince,
      userId: _userId,
      ...press
    } = PRESS;
    await d1.client.leadMessage.create({
      data: {
        ...press,
        ...IDS,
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
    const press = await inState("unconfirmed");
    await anotherEmail({ messageId: null, unipileMessageId: null });

    await expect(messages().isHeldByAnother(press, HELD)).resolves.toBe(false);
    await expect(messages().markFound(press, FOUND)).resolves.toBe(true);
    await expect(messages().markFound(press, FOUND)).resolves.toBe(false);
    const { since: _since, until: _until, ...sent } = LOST;
    await expect(stored()).resolves.toMatchObject({ ...IDS, ...sent, state: "sent" });
  });

  it("is sent after a bounce only when that was already seen, and remembers it", async () => {
    const press = await inState("bounced", { failure: "wrong_address" });
    const { sendTo } = await stored();

    await expect(messages().markFound({ ...press, state: "sending" }, FOUND)).resolves.toBe(false);
    await expect(
      messages().markFound(press, { ...FOUND, stillLost: [{ ...LOST, personId: null }] }),
    ).resolves.toBe(true);
    await expect(stored()).resolves.toMatchObject({
      bounces: [{ failure: "wrong_address", sendTo }],
      failure: null,
      lostPresses: [{ ...LOST, personId: null }],
      state: "sent",
    });
  });

  it.each([
    { name: "its Message-ID", data: { unipileMessageId: null } },
    { name: "its Message-ID in brackets", data: { messageId: FORMS[0], unipileMessageId: null } },
    { name: "its id at Unipile", data: { messageId: null } },
  ])("belongs to the message that holds $name", async ({ data }) => {
    const press = await inState("unconfirmed");
    await anotherEmail(data);

    await expect(messages().isHeldByAnother(press, HELD)).resolves.toBe(true);
    await expect(messages().markFound(press, FOUND)).resolves.toBe(false);
    await expect(stored()).resolves.toMatchObject({ messageId: null, state: "unconfirmed" });
  });

  it.each<[string, Partial<Prisma.LeadMessageUncheckedCreateInput>, string | null, boolean]>([
    ["whose account was connected again", { sendingAccountId: null }, "ada", true],
    ["whose account was replaced", { sendingAccountId: "a_2" }, "ada", true],
    ["of another mailbox", { providerUserId: "grace", sendingAccountId: "a_2" }, "ada", false],
    ["of nobody known", { providerUserId: null, sendingAccountId: null }, null, false],
    ["of nobody known, on the same account", { providerUserId: null }, null, true],
  ])("belongs to the message that holds it %s", async (_whose, data, providerUserId, expected) => {
    await seedAccount({ id: "a_2", connectedAt: null, removedAt: NOW });
    const press = await inState("unconfirmed");
    await anotherEmail(data);
    const account = { ...ACCOUNT, providerUserId };

    await expect(messages().isHeldByAnother(press, { ...HELD, account })).resolves.toBe(expected);
    await expect(messages().markFound(press, { ...FOUND, account })).resolves.toBe(!expected);
  });

  it("isn't held by a message of another organization", async () => {
    const press = await inState("unconfirmed");
    await seedOrganization(d1.client, "o_2");
    await seedProduct(d1.client, "p_2", "o_2");
    await seedLead(d1.client, "l_2", { organizationId: "o_2", productId: "p_2" });
    await anotherEmail({ leadId: "l_2", organizationId: "o_2" });

    await expect(messages().isHeldByAnother(press, HELD)).resolves.toBe(false);
    await expect(messages().markFound(press, FOUND)).resolves.toBe(true);
  });

  it("goes to one of two messages that are looked for at the same moment", async () => {
    const first = await inState("unconfirmed");
    await anotherEmail({ ...NO_IDS, state: "unconfirmed" });
    const other = { ...first, id: "m_other", pressId: "press_other" };

    const found = await Promise.all(
      [first, other].map(async (press) => messages().markFound(press, FOUND)),
    );

    expect(found.filter(Boolean)).toHaveLength(1);
  });

  it("is told apart from other emails when it has no id at all", async () => {
    const press = await inState("unconfirmed");
    await anotherEmail(NO_IDS);
    const nothing = { account: ACCOUNT, messageIds: [], unipileMessageId: null };

    await expect(messages().isHeldByAnother(press, nothing)).resolves.toBe(false);
    await expect(
      messages().markFound(press, { ...FOUND, facts: NO_IDS, messageIds: [] }),
    ).resolves.toBe(true);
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

describe("the messages an email may answer", () => {
  const OTHERS = Array.from({ length: 300 }, (_, index) => `<${String(index)}@elsewhere.example>`);
  const SEARCH: AnswerSearch = {
    messageIds: [],
    sendTo: "someone@example.com",
    threadId: IDS.threadId,
    unipileAccountId: "acc_a_1",
  };

  it("are what its account sent, while it is connected", async () => {
    await inState("sent", IDS);
    await messages().saveReceived(RECEIVED);

    await expect(messages().listAnswerable(SEARCH)).resolves.toEqual([
      {
        accountId: "a_1",
        accountName: null,
        accountUserId: null,
        id: "m_1",
        isHandedOver: false,
        kind: "first",
        leadId: "l_1",
        messageId: IDS.messageId,
        occurredAt: NOW,
        organizationId: PRESS.organizationId,
        sendTo: PRESS.sendTo,
        sentFrom: IDS.sentFrom,
        subject: PRESS.subject,
        takenOverBy: null,
        threadId: IDS.threadId,
      },
    ]);
    await expect(
      messages().listAnswerable({ ...SEARCH, unipileAccountId: "acc_other" }),
    ).resolves.toEqual([]);

    await d1.client.leadMessage.updateMany({ data: { state: "failed" } });
    await expect(messages().listAnswerable(SEARCH)).resolves.toEqual([]);

    await d1.client.leadMessage.updateMany({ data: { state: "sent" } });
    await d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } });
    await expect(messages().listAnswerable(SEARCH)).resolves.toEqual([]);
  });

  it("are also the emails of a sequence from the account that its member had before", async () => {
    await seedUser(d1.client, "u_2");
    await seedAccount({ id: "a_old", connectedAt: null, removedAt: NOW, unipileAccountId: null });
    await seedAccount({ id: "a_of_ben", userId: "u_2" });
    const sent = [
      { id: "m_old", senderId: "u_1", sendingAccountId: "a_old" },
      { id: "m_deleted", senderId: "u_1", sendingAccountId: null },
      { id: "m_by_hand", senderId: null, sendingAccountId: "a_old" },
      { id: "m_of_ben", senderId: "u_2", sendingAccountId: "a_of_ben" },
      { channel: "direct", id: "m_in_chat", senderId: "u_1", sendingAccountId: "a_old" },
      { id: "m_failed", senderId: "u_1", sendingAccountId: "a_old", state: "failed" },
    ] as const;

    for (const { senderId, ...message } of sent) {
      const leadStepId = senderId === null ? null : `s_${message.id}`;

      if (leadStepId !== null) {
        const step = { arrivedAt: NOW, campaignId: "p_1", dueAt: NOW, leadId: "l_1", senderId };
        await d1.client.leadStep.create({
          data: { ...step, id: leadStepId, stepId: leadStepId, type: "email", waitsUntil: NOW },
        });
      }

      await d1.client.leadMessage.create({
        data: {
          channel: "email",
          direction: "outgoing",
          kind: "step",
          leadId: "l_1",
          occurredAt: NOW,
          organizationId: "o_1",
          pressId: message.id,
          sendTo: PRESS.sendTo,
          state: "sent",
          text: "Hi",
          threadId: IDS.threadId,
          ...message,
          leadStepId,
        },
      });
    }

    const found = await messages().listAnswerable(SEARCH);
    expect(found.map(({ id, takenOverBy }) => [id, takenOverBy])).toEqual([
      ["m_old", "a_1"],
      ["m_deleted", "a_1"],
    ]);
    const ofBen = await messages().listAnswerable({ ...SEARCH, unipileAccountId: "acc_a_of_ben" });
    expect(ofBen.map(({ id, takenOverBy }) => [id, takenOverBy])).toEqual([["m_of_ben", null]]);

    const handedOver = async (): Promise<string[]> =>
      (await messages().listAnswerable(SEARCH)).flatMap((one) => (one.isHandedOver ? one.id : []));
    await seedSequence("u_1");
    await expect(handedOver()).resolves.toEqual([]);
    await d1.client.campaignSequence.updateMany({ data: { senderId: "u_2" } });
    await expect(handedOver()).resolves.toEqual(["m_old", "m_deleted"]);
  });

  it("are also what its mailbox sent from an earlier account, for one account only", async () => {
    const foundBy = async (id: string) => {
      const found = await messages().listAnswerable({ ...SEARCH, unipileAccountId: `acc_${id}` });
      return found.map(({ accountId, id: messageId }) => [accountId, messageId]);
    };
    await inState("sent", IDS);
    await seedOrganization(d1.client, "o_2");

    for (const id of ["u_2", "u_3"]) {
      await seedUser(d1.client, id);
    }

    await seedAccount({ id: "a_2", providerUserId: "ada", userId: "u_2" });
    await seedAccount({ id: "a_3", providerUserId: "ada", userId: "u_3" });
    await seedAccount({ id: "a_4", organizationId: "o_2", providerUserId: "ada" });
    await expect(foundBy("a_1")).resolves.toEqual([["a_1", "m_1"]]);
    await expect(foundBy("a_2"), "its own account is connected").resolves.toEqual([]);

    await d1.client.sendingAccount.update({
      data: { connectedAt: null, removedAt: NOW, unipileAccountId: null },
      where: { id: "a_1" },
    });
    await seedAccount({ id: "a_5", providerUserId: "grace" });

    for (const isDeleted of [false, true]) {
      if (isDeleted) {
        await d1.client.sendingAccount.delete({ where: { id: "a_1" } });
      }

      await expect(foundBy("a_2")).resolves.toEqual([["a_2", "m_1"]]);
      await expect(foundBy("a_3"), "another account comes first").resolves.toEqual([]);
      await expect(foundBy("a_4"), "another organization").resolves.toEqual([]);
      await expect(foundBy("a_5"), "another mailbox").resolves.toEqual([]);
    }
  });

  it("go to the account of a shared mailbox that wrote last, while that one runs", async () => {
    const foundBy = async (id: string) => {
      const found = await messages().listAnswerable({ ...SEARCH, unipileAccountId: `acc_${id}` });
      return found.map(({ accountId, id: messageId }) => [accountId, messageId]);
    };
    await inState("sent", IDS);
    await seedUser(d1.client, "u_2");
    await seedAccount({ id: "a_2", providerUserId: "ada", userId: "u_2" });
    await d1.client.leadMessage.create({
      data: {
        channel: "email",
        direction: "outgoing",
        id: "m_2",
        kind: "answer",
        leadId: "l_1",
        occurredAt: minutesAfter(5),
        organizationId: "o_1",
        pressId: "press_2",
        providerUserId: "ada",
        sendingAccountId: "a_2",
        sendTo: PRESS.sendTo,
        state: "sent",
        text: "Hi",
      },
    });
    await d1.client.sendingAccount.update({
      data: { providerUserId: "ada" },
      where: { id: "a_1" },
    });
    const byLast = [
      ["a_2", "m_2"],
      ["a_2", "m_1"],
    ];
    await expect(foundBy("a_2")).resolves.toEqual(byLast);
    await expect(foundBy("a_1")).resolves.toEqual([]);

    await d1.client.sendingAccount.update({ data: { status: "errored" }, where: { id: "a_2" } });
    await expect(foundBy("a_2")).resolves.toEqual(byLast);
    await expect(foundBy("a_1")).resolves.toEqual(byLast.map(([, id]) => ["a_1", id]));
  });

  it("go to who sent them for a sequence, also from a new account of a shared mailbox", async () => {
    const foundBy = async (id: string) => {
      const found = await messages().listAnswerable({ ...SEARCH, unipileAccountId: `acc_${id}` });
      return found.map(({ id: messageId, takenOverBy }) => [messageId, takenOverBy]);
    };
    await seedUser(d1.client, "u_2");
    await seedAccount({ id: "a_0", providerUserId: "ada", userId: "u_2" });
    await d1.client.sendingAccount.update({
      data: { providerUserId: "ada" },
      where: { id: "a_1" },
    });
    await d1.client.leadStep.create({
      data: {
        arrivedAt: NOW,
        campaignId: "p_1",
        dueAt: NOW,
        id: "s_1",
        leadId: "l_1",
        senderId: "u_1",
        stepId: "s_1",
        type: "email",
        waitsUntil: NOW,
      },
    });
    await d1.client.leadMessage.create({
      data: {
        channel: "email",
        direction: "outgoing",
        id: "m_step",
        kind: "step",
        leadId: "l_1",
        leadStepId: "s_1",
        occurredAt: NOW,
        organizationId: "o_1",
        pressId: "press_step",
        providerUserId: "ada",
        sendTo: PRESS.sendTo,
        state: "sent",
        text: "Hi",
        threadId: IDS.threadId,
      },
    });

    await seedSequence("u_1");
    await expect(foundBy("a_1")).resolves.toEqual([["m_step", null]]);
    await expect(foundBy("a_0")).resolves.toEqual([]);

    await d1.client.campaignSequence.updateMany({ data: { senderId: "u_2" } });
    await expect(foundBy("a_1"), "somebody else sends by now").resolves.toEqual([
      ["m_step", "a_1"],
    ]);
    await expect(foundBy("a_0")).resolves.toEqual([]);

    await d1.client.sendingAccount.update({
      data: { connectedAt: null, removedAt: NOW },
      where: { id: "a_1" },
    });
    await expect(foundBy("a_0")).resolves.toEqual([["m_step", null]]);
  });

  it("are all those to the leads that a full search would match, and no others", async () => {
    const LEADS = ["l_1", "l_2", "l_3"];
    const MESSAGE_IDS = ["<1@mail.example>", "2@mail.example", "<3@mail.example>"];
    const THREADS = ["thread_1", "thread_2"];
    const ADDRESSES = ["tobin@example.com", "Robin@Example.com"];

    for (const id of LEADS.slice(1)) {
      await seedLead(d1.client, id, { organizationId: "o_1", productId: "p_1" });
    }

    await seedAccount({ id: "a_2", kind: "linkedin" });
    const outgoing = fc.record({
      leadId: fc.constantFrom(...LEADS),
      messageId: fc.option(fc.constantFrom(...MESSAGE_IDS)),
      minutes: fc.nat({ max: 5 }),
      sendingAccountId: fc.constantFrom("a_1", "a_1", "a_1", "a_2", null),
      sendTo: fc.constantFrom(...ADDRESSES),
      state: fc.constantFrom<LeadMessageState[]>(
        "sending",
        "sent",
        "bounced",
        "failed",
        "unconfirmed",
        "not_found",
        "unchecked",
      ),
      threadId: fc.option(fc.constantFrom(...THREADS)),
    });
    const search = fc.record({
      hasOthers: fc.boolean(),
      messageIds: fc.uniqueArray(fc.constantFrom(...MESSAGE_IDS), { maxLength: 2 }),
      sendTo: fc.constantFrom("tobin@example.com", "robin@example.com", "someone@example.com"),
      threadId: fc.option(fc.constantFrom(...THREADS, "thread_other")),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(outgoing, { maxLength: 8 }),
        search,
        async (sent, { hasOthers, messageIds, sendTo, threadId }) => {
          await d1.client.leadMessage.deleteMany();
          await d1.client.leadMessage.createMany({
            data: sent.map(({ minutes, ...message }, index) => ({
              ...message,
              channel: "email",
              direction: "outgoing",
              id: `m_${String(index)}`,
              kind: "answer",
              occurredAt: minutesAfter(minutes),
              organizationId: "o_1",
              pressId: `press_${String(index)}`,
              text: "Hi",
            })),
          });
          const everything = await d1.client.leadMessage.findMany({
            orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
            where: { sendingAccountId: "a_1", state: { not: "failed" } },
          });
          const matched = everything.filter(
            (message) =>
              (message.threadId !== null && message.threadId === threadId) ||
              (message.messageId !== null && messageIds.includes(message.messageId)) ||
              (message.messageId === null &&
                message.threadId === null &&
                message.sendTo.toLowerCase() === sendTo),
          );
          const leadIds = new Set(matched.map(({ leadId }) => leadId));

          const found = await messages().listAnswerable({
            messageIds: hasOthers ? [...OTHERS, ...messageIds] : messageIds,
            sendTo,
            threadId,
            unipileAccountId: "acc_a_1",
          });

          expect(found.map(({ id }) => id)).toEqual(
            everything.filter(({ leadId }) => leadIds.has(leadId)).map(({ id }) => id),
          );
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("claiming an answer", () => {
  const ANSWER: NewAnswer = {
    ...PRESS,
    after: null,
    id: "m_answer",
    kind: "answer",
    pressId: "press_answer",
    sentBefore: 0,
    threadId: "chat_1",
  };
  const NEXT: NewAnswer = {
    ...ANSWER,
    after: ANSWER.id,
    id: "m_next",
    occurredAt: minutesAfter(1),
    pressId: "press_next",
  };

  async function answeredBefore(state: LeadMessageState): Promise<void> {
    await messages().claimAnswer(ANSWER);
    await d1.client.leadMessage.updateMany({ data: { state } });
  }

  it("gives it to one of many presses at the same moment", async () => {
    const claimed = await Promise.all(
      Array.from({ length: 6 }, async (_, press) =>
        messages().claimAnswer({ ...ANSWER, id: `m_${String(press)}` }),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(messages().findById(`m_${String(claimed.indexOf(true))}`)).resolves.toMatchObject({
      direction: "outgoing",
      kind: "answer",
      state: "sending",
      threadId: "chat_1",
    });
  });

  it.each<[LeadMessageState, boolean, boolean]>([
    ["sending", false, false],
    ["unconfirmed", false, false],
    ["unchecked", false, false],
    ["not_found", true, true],
    ["failed", true, true],
    ["sent", false, true],
    ["bounced", false, true],
  ])(
    "after one that is %s: in the same words %s, in others %s",
    async (state, inSameWords, inOthers) => {
      await answeredBefore(state);
      await expect(messages().claimAnswer(NEXT)).resolves.toBe(inSameWords);

      await d1.client.leadMessage.deleteMany();
      await answeredBefore(state);
      await expect(messages().claimAnswer({ ...NEXT, text: "Other words" })).resolves.toBe(
        inOthers,
      );
    },
  );

  it.each<LeadMessageState>(["sent", "bounced"])(
    "in the same words goes to a caller who saw that they were %s",
    async (state) => {
      await answeredBefore(state);

      await expect(messages().claimAnswer({ ...NEXT, sentBefore: 1 })).resolves.toBe(true);
    },
  );

  it("refuses a caller who missed the last one, but not one who missed what the lead wrote", async () => {
    await answeredBefore("failed");
    await expect(messages().claimAnswer({ ...NEXT, after: null })).resolves.toBe(false);

    await messages().saveReceived({ ...RECEIVED, occurredAt: minutesAfter(1) });
    await expect(messages().claimAnswer(NEXT)).resolves.toBe(true);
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

describe("claiming a connection request", () => {
  const REQUEST: NewPress = {
    ...PRESS,
    channel: "direct",
    id: "m_request",
    kind: "request",
    sendTo: "https://linkedin.com/in/tobin",
    subject: null,
    text: "",
  };

  const again = (state: LeadMessageState, change: Partial<NewPress> = {}): NewPress => ({
    ...REQUEST,
    after: { pressId: "press_1", state },
    pressId: "press_2",
    ...change,
  });

  const storedRequest = async () =>
    messages().findRequest({ leadId: "l_1", sendingAccountId: "a_1" });

  it("gives it to one of many presses, beside the first message and a colleague's request", async () => {
    await seedUser(d1.client, "u_2");
    await seedAccount({ id: "a_2", userId: "u_2" });
    const claimed = await Promise.all(
      Array.from({ length: 6 }, async (_, press) =>
        messages().claimFirst({ ...REQUEST, id: `r_${String(press)}` }),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(storedRequest()).resolves.toMatchObject({ kind: "request", state: "sending" });
    await expect(
      messages().claimFirst({ ...REQUEST, id: "r_other", sendingAccountId: "a_2", userId: "u_2" }),
    ).resolves.toBe(true);
    await expect(messages().claimFirst({ ...PRESS, channel: "direct" })).resolves.toBe(true);
    await expect(
      messages().findFirstTo({ channel: "direct", leadId: "l_1" }),
    ).resolves.toMatchObject({ id: PRESS.id });
  });

  it.each<[LeadMessageState, boolean, boolean]>([
    ["failed", true, true],
    ["not_found", true, true],
    ["sent", false, true],
    ["unchecked", false, true],
    ["sending", false, false],
    ["unconfirmed", false, false],
  ])("while it is %s: %s, and to another profile: %s", async (state, toThem, toAnother) => {
    await messages().claimFirst(REQUEST);
    await d1.client.leadMessage.updateMany({ data: { state } });

    await expect(
      messages().claimFirst(again(state, { sendTo: REQUEST.sendTo.toUpperCase() })),
    ).resolves.toBe(toThem);
    await d1.client.leadMessage.updateMany({ data: { pressId: "press_1", state } });
    await expect(
      messages().claimFirst(again(state, { sendTo: "https://linkedin.com/in/robin" })),
    ).resolves.toBe(toAnother);
  });

  it("remembers who was asked", async () => {
    await messages().claimFirst(REQUEST);
    await expect(messages().savePerson({ ...REQUEST, pressId: "press_0" }, "p_1")).resolves.toBe(
      false,
    );
    await expect(messages().savePerson(REQUEST, "p_1")).resolves.toBe(true);
    await messages().markUnsure(REQUEST, "not_found");
    await expect(storedRequest()).resolves.toMatchObject({ personId: "p_1", unsureSince: NOW });

    await messages().claimFirst(again("not_found", { personId: "p_2", unsureSince: NOW }));
    await expect(storedRequest()).resolves.toMatchObject({ personId: "p_2", unsureSince: NOW });
  });
});

describe("a request that a step of a sequence makes", () => {
  const STEP = "ls_1";
  const request = { ...PRESS, channel: "direct", kind: "request", leadStepId: STEP } as const;
  const stepOf = async (id: string = request.id) => (await messages().findById(id))?.leadStepId;

  beforeEach(async () => {
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_1", enteredAt: NOW, leadId: "l_1", stepId: STEP },
    });
    await d1.client.leadStep.create({
      data: {
        arrivedAt: NOW,
        campaignId: "p_1",
        dueAt: NOW,
        id: STEP,
        leadId: "l_1",
        stepId: STEP,
        type: "connect",
        waitsUntil: NOW,
      },
    });
  });

  it("belongs to its step, until somebody asks again by hand", async () => {
    const press = async (pressId: string, leadStepId: string | null) => {
      const after = await messages().findById(request.id);
      await messages().claimFirst({ ...request, after, leadStepId, pressId });
    };

    await press("press_1", STEP);
    await expect(stepOf()).resolves.toBe(STEP);
    await messages().markUnsure(request, "not_found");
    await press("press_2", null);
    await expect(stepOf()).resolves.toBeNull();
  });

  it("goes to nobody whom the sequence was stopped for just before", async () => {
    await d1.client.sequenceLead.updateMany({ data: { outcome: "stopped", stepId: null } });
    await expect(messages().claimFirst(request)).resolves.toBe(false);
    await expect(messages().claimFirst({ ...request, leadStepId: null })).resolves.toBe(true);
  });

  it("leaves its step to another account when it is refused", async () => {
    await messages().claimFirst(request);
    await messages().markFailed(request, "request_limit");
    await expect(stepOf()).resolves.toBeNull();

    await d1.client.sendingAccount.update({
      where: { id: "a_1" },
      data: { connectedAt: null, removedAt: NOW },
    });
    await seedAccount({ id: "a_new" });
    const anew = { ...request, id: "m_new", pressId: "press_new", sendingAccountId: "a_new" };

    await expect(messages().claimFirst(anew)).resolves.toBe(true);
    await expect(stepOf("m_new")).resolves.toBe(STEP);
  });

  it("forgets the note that it went out without, once", async () => {
    await messages().claimFirst(request);
    await messages().forgetNote({ ...request, pressId: "press_older" });
    await expect(messages().findById(request.id)).resolves.toMatchObject({ text: "Hi Tobin" });
    await messages().forgetNote(request);
    await expect(messages().findById(request.id)).resolves.toMatchObject({ text: "" });
  });
});

describe("the text of a step", () => {
  const STEP = "ls_1";
  const TEXT: NewStepMessage = {
    channel: "email",
    claimedAt: NOW,
    html: "<p>Hi Tobin</p>",
    id: "m_step",
    kind: "step",
    leadId: "l_1",
    leadStepId: STEP,
    occurredAt: minutesAfter(1),
    organizationId: "o_1",
    pressId: "press_step",
    providerUserId: "ada",
    sendTo: "tobin@example.com",
    sendingAccountId: "a_1",
    subject: "Hello",
    text: "Hi Tobin",
    threadId: "thread_1",
    userId: "u_1",
  };
  const ANSWER: NewAnswer = {
    ...PRESS,
    after: null,
    kind: "answer",
    sentBefore: 0,
    threadId: null,
  };

  beforeEach(async () => {
    await d1.client.sequenceLead.create({
      data: { campaignId: "p_1", enteredAt: NOW, leadId: "l_1", stepId: STEP },
    });
    await d1.client.leadStep.create({
      data: {
        arrivedAt: NOW,
        campaignId: "p_1",
        claimedAt: NOW,
        dueAt: NOW,
        id: STEP,
        leadId: "l_1",
        state: "doing",
        stepId: STEP,
        type: "email",
        waitsUntil: NOW,
      },
    });
  });

  it("is taken once, with its HTML and thread, and found by its step", async () => {
    const claimed = await Promise.all(
      Array.from({ length: 6 }, async (_, press) =>
        messages().claimStep({ ...TEXT, id: `m_${String(press)}` }),
      ),
    );

    expect(claimed.filter(Boolean)).toHaveLength(1);
    await expect(messages().findOfStep({ leadId: "l_1", stepId: STEP })).resolves.toMatchObject({
      direction: "outgoing",
      html: "<p>Hi Tobin</p>",
      kind: "step",
      leadStepId: STEP,
      occurredAt: minutesAfter(1),
      state: "sending",
      subject: "Hello",
      threadId: "thread_1",
    });
    await expect(messages().findOfStep({ leadId: "l_1", stepId: "other" })).resolves.toBeNull();
  });

  it("has no HTML when it is plain", async () => {
    const { html: _html, ...plain } = TEXT;
    await expect(messages().claimStep(plain)).resolves.toBe(true);
    await expect(messages().findById(TEXT.id)).resolves.toMatchObject({ html: null });
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "another job took the step",
      async () => d1.client.leadStep.updateMany({ data: { claimedAt: minutesAfter(20) } }),
    ],
    [
      "the step went back",
      async () => d1.client.leadStep.updateMany({ data: { state: "waiting" } }),
    ],
    [
      "the lead moved on",
      async () => d1.client.sequenceLead.updateMany({ data: { stepId: "other" } }),
    ],
    [
      "the lead replied",
      async () => d1.client.leadStep.updateMany({ data: { answer: "replied" } }),
    ],
    [
      "the account was removed",
      async () =>
        d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } }),
    ],
  ])("isn't taken when %s", async (_reason, happen) => {
    await happen();
    await expect(messages().claimStep(TEXT)).resolves.toBe(false);
  });

  it("holds back what a member sends in the same minutes", async () => {
    await expect(messages().claimFirst(PRESS)).resolves.toBe(false);
    await expect(messages().claimAnswer(ANSWER)).resolves.toBe(false);
    await expect(messages().isHeldBySequence("l_1", PRESS)).resolves.toBe(true);

    const later = { sequenceFreeSince: NOW };
    await expect(messages().isHeldBySequence("l_1", later)).resolves.toBe(false);
    await expect(messages().claimAnswer({ ...ANSWER, ...later })).resolves.toBe(true);
    await d1.client.leadStep.updateMany({ data: { state: "done" } });
    await expect(messages().claimFirst({ ...PRESS, id: "m_first" })).resolves.toBe(true);
  });

  it("is the only contact until something else reached the lead", async () => {
    await messages().claimStep(TEXT);
    await messages().claimFirst({
      ...PRESS,
      channel: "direct",
      id: "m_request",
      kind: "request",
      leadStepId: STEP,
    });
    await expect(messages().hasOtherContact(TEXT)).resolves.toBe(false);

    await messages().claimAnswer({ ...ANSWER, id: "m_answer", sequenceFreeSince: NOW });
    await expect(messages().hasOtherContact(TEXT)).resolves.toBe(true);
    await d1.client.leadMessage.update({ where: { id: "m_answer" }, data: { state: "bounced" } });
    await expect(messages().hasOtherContact(TEXT)).resolves.toBe(false);
  });
});

describe("the message someone on LinkedIn answers", () => {
  const WRITTEN = {
    channel: "direct" as const,
    direction: "outgoing" as const,
    kind: "first" as const,
    leadId: "l_1",
    organizationId: "o_1",
    personId: "p_1",
    pressId: "press_1",
    sendTo: "https://linkedin.com/in/tobin",
    sendingAccountId: "a_1",
    state: "sent" as const,
    text: "Hi",
  };
  const find = async (
    change: Partial<Parameters<LeadMessageRepository["findWrittenTo"]>[0]> = {},
  ) => {
    const found = await messages().findWrittenTo({
      chatId: "chat_1",
      personId: "p_1",
      unipileAccountId: "acc_a_1",
      writtenBefore: minutesAfter(10),
      ...change,
    });

    return found?.id ?? null;
  };

  it("is the last one before it in the chat, or else to the person", async () => {
    await d1.client.leadMessage.createMany({
      data: [
        { ...WRITTEN, id: "m_chat", occurredAt: minutesAfter(1), threadId: "chat_1" },
        {
          ...WRITTEN,
          id: "m_later",
          kind: "answer",
          occurredAt: minutesAfter(2),
          threadId: "chat_1",
        },
        { ...WRITTEN, id: "m_asked", kind: "request", occurredAt: minutesAfter(3) },
      ],
    });

    await expect(find()).resolves.toBe("m_later");
    await expect(find({ writtenBefore: minutesAfter(2) })).resolves.toBe("m_chat");
    await expect(find({ writtenBefore: minutesAfter(1) })).resolves.toBeNull();
    await expect(find({ chatId: "chat_2" })).resolves.toBe("m_asked");
    await expect(find({ chatId: "chat_2", personId: "p_2" })).resolves.toBeNull();
    await expect(find({ unipileAccountId: "acc_other" })).resolves.toBeNull();
  });

  it.each(["failed", "not_found"] as const)("is never one that is %s", async (state) => {
    await d1.client.leadMessage.create({ data: { ...WRITTEN, id: "m_1", occurredAt: NOW, state } });
    await expect(find()).resolves.toBeNull();
  });

  it("is gone with the account's connection", async () => {
    await d1.client.leadMessage.create({ data: { ...WRITTEN, id: "m_1", occurredAt: NOW } });
    await expect(find()).resolves.toBe("m_1");
    await d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } });
    await expect(find()).resolves.toBeNull();
  });

  describe("for a sequence that somebody else sends by now", () => {
    const ARRIVED = {
      personId: "p_1",
      unipileAccountId: "acc_a_1",
      writtenBefore: minutesAfter(10),
    };
    const findHandedOver = async (change: Partial<typeof ARRIVED> = {}) =>
      (await messages().findHandedOver({ ...ARRIVED, ...change }))?.id ?? null;

    async function seedSent(
      id: string,
      minutes: number,
      message: Partial<Prisma.LeadMessageUncheckedCreateInput> = {},
    ): Promise<void> {
      const at = { arrivedAt: NOW, dueAt: NOW, waitsUntil: NOW };
      const { id: leadStepId } = await d1.client.leadStep.create({
        data: {
          ...at,
          campaignId: "p_1",
          leadId: "l_1",
          personId: "p_1",
          senderId: "u_1",
          stepId: id,
          type: "message",
        },
      });
      await d1.client.leadMessage.create({
        data: {
          ...WRITTEN,
          id,
          kind: "step",
          leadStepId,
          occurredAt: minutesAfter(minutes),
          pressId: id,
          sendingAccountId: null,
          ...message,
        },
      });
    }

    beforeEach(async () => {
      await seedUser(d1.client, "u_2");
      await seedSequence("u_2");
    });

    it("is the last one that the member behind the account sent them", async () => {
      await seedSent("m_asked", 1, { kind: "request" });
      await seedSent("m_text", 2);
      await seedSent("m_lost", 3, { state: "not_found" });
      await seedSent("m_email", 4, { channel: "email" });

      await expect(findHandedOver()).resolves.toBe("m_text");
      await expect(findHandedOver({ writtenBefore: minutesAfter(2) })).resolves.toBe("m_asked");
      await expect(findHandedOver({ writtenBefore: minutesAfter(1) })).resolves.toBeNull();
      await expect(findHandedOver({ personId: "p_2" })).resolves.toBeNull();
      await expect(findHandedOver({ unipileAccountId: "acc_other" })).resolves.toBeNull();
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        "the member sends it still",
        async () => d1.client.campaignSequence.updateMany({ data: { senderId: "u_1" } }),
      ],
      [
        "somebody else sent the message",
        async () => d1.client.leadStep.updateMany({ data: { senderId: "u_2" } }),
      ],
      [
        "the account is gone",
        async () =>
          d1.client.sendingAccount.updateMany({ data: { connectedAt: null, removedAt: NOW } }),
      ],
      [
        "the account belongs to another organization",
        async () => d1.client.sendingAccount.updateMany({ data: { organizationId: null } }),
      ],
    ])("is none when %s", async (_why, change) => {
      await seedSent("m_text", 1);
      await expect(findHandedOver()).resolves.toBe("m_text");
      await change();
      await expect(findHandedOver()).resolves.toBeNull();
    });
  });
});

describe("the messages of an account that may bounce", () => {
  it("are found by their Message-ID, and the recent ones without any", async () => {
    await inState("sent", { messageId: IDS.messageId });
    const find = async (messageId: string, { id = "a_1", organizationId = "o_1" } = {}) =>
      messages().listBounceable({
        account: { id, providerUserId: id === "a_1" ? null : id },
        messageIds: [messageId],
        organizationId,
        withoutIdSince: minutesAfter(-1),
      });

    await expect(find("<1@mail.example>")).resolves.toMatchObject([{ leadId: "l_1" }]);
    await expect(find("<2@mail.example>")).resolves.toEqual([]);
    await expect(find("<1@mail.example>", { id: "grace" })).resolves.toEqual([]);
    await expect(find("<1@mail.example>", { id: "ada" })).resolves.toMatchObject([{ id: "m_1" }]);
    await expect(find("<1@mail.example>", { id: "ada", organizationId: "o_2" })).resolves.toEqual(
      [],
    );

    await d1.client.leadMessage.updateMany({ data: { state: "bounced" } });
    await expect(find("<1@mail.example>")).resolves.toMatchObject([{ leadId: "l_1" }]);
    await d1.client.leadMessage.updateMany({ data: { messageId: null } });
    await expect(find("<1@mail.example>")).resolves.toEqual([]);

    await d1.client.leadMessage.updateMany({ data: { state: "sent" } });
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
