import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema } from "@huglead/shared/dtos";
import type { AnswerLeadBody, SendLeadMessageBody } from "@huglead/shared/validators";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobDelays, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { captureConsoleLines } from "../helpers/console-lines.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import type { FakeLinkedinMessage, FakePerson } from "../helpers/fake-linkedin.js";
import type { UnipileFailure } from "../helpers/fake-unipile-part.js";
import type { FakeUnipile, UnipileEvent } from "../helpers/fake-unipile.js";
import { answerSeen, leadMessageClient, leadState, storedMessage } from "../helpers/lead-email.js";
import {
  callsTo,
  DIRECT_TEXT,
  type LinkedinLead,
  seedLinkedinLead,
  seenMessage,
  seenProfile,
} from "../helpers/lead-linkedin.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sendingClient, setUpSending } from "../helpers/sending.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";
import { everyStoredWord } from "../helpers/stored-words.js";

const { mockGetSession, mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

const { app } = await import("../../src/app.js");
const { prisma } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const client = leadMessageClient(web);

const ANSWER = "Sure, ours are a mess.";
const SECRET = "a-private-word";
const FIRST_SENDS = /\/inboxes\/CLASSIC_PRIMARY\/chats\/send$/u;
const ANSWER_SENDS = /\/messages\/send$/u;
const REQUESTS = /\/users\/me\/relation-requests$/u;
const EVERY_SEND = /\/(?:chats|messages)\/send$|\/relation-requests$/u;
const BUSY: UnipileFailure = {
  status: httpStatus.SERVICE_UNAVAILABLE,
  type: "provider/service_unavailable",
};
const UNREADABLE: UnipileFailure[] = [
  { status: httpStatus.TOO_MANY_REQUESTS, type: "api/too_many_requests" },
  { status: httpStatus.NOT_FOUND, type: "provider/resource_not_found" },
  { status: httpStatus.UNAUTHORIZED, type: "provider/invalid_authorization" },
];

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;
let accountId: string;

async function seedConnected(change: Partial<FakePerson> = {}): Promise<LinkedinLead> {
  return seedLinkedinLead(unipile, organization, { distance: "FIRST_DEGREE", ...change });
}

async function press(
  to: LinkedinLead,
  after: string | null = null,
  change: Partial<SendLeadMessageBody> = {},
) {
  const { connection, messages, status } = await client.message(
    member,
    to.lead,
    seenMessage(to, after, change),
  );

  return { connection, first: messages.find(({ kind }) => kind === "first"), status };
}

async function writtenTo(change: Partial<FakePerson> = {}): Promise<LinkedinLead> {
  const to = await seedConnected(change);
  await press(to);

  return to;
}

async function requested(): Promise<LinkedinLead> {
  const to = await seedLinkedinLead(unipile, organization);
  await client.connect(member, to.lead, seenProfile(to));

  return to;
}

async function hear({ person }: LinkedinLead, text = ANSWER): Promise<UnipileEvent> {
  vi.setSystemTime(Date.now() + time.ONE_MINUTE);
  const event = unipile.write(accountId, person, text);
  await accounts.receive({ event });

  return event;
}

async function lookAgain(minutes: 1 | 5 | 15): Promise<void> {
  vi.setSystemTime(Date.now() + minutes * time.ONE_MINUTE);
  await deliverJobs(
    sentJobs.filter((job) => job.type === "message.look" && jobDelays.get(job) === minutes * 60),
  );
}

async function lastMessage(to: LinkedinLead) {
  const { messages } = await client.thread(member, to.lead);
  const message = messages.at(-1);

  if (message === undefined) {
    throw new Error("Nothing was said yet");
  }

  return message;
}

async function answerTo({ lead }: LinkedinLead, text: string): Promise<AnswerLeadBody> {
  return answerSeen((await client.thread(member, lead)).messages, text);
}

async function answer(to: LinkedinLead, text: string) {
  return client.answer(member, to.lead, await answerTo(to, text));
}

async function received({ lead }: LinkedinLead) {
  return prisma.leadMessage.findMany({ where: { direction: "incoming", leadId: lead.id } });
}

function firstSends(): Request[] {
  return callsTo(unipile, FIRST_SENDS);
}

function lose(): void {
  unipile.linkedin.loseNextAnswer(async () => Promise.reject(new TypeError("fetch failed")));
}

function takeWithoutId({ person }: LinkedinLead, readBack: UnipileFailure): void {
  const { id: chat_id } = unipile.linkedin.openChat(accountId, person);
  unipile.linkedin.loseNextAnswer(async () => {
    unipile.failNextWith(readBack);
    const object = callsTo(unipile, ANSWER_SENDS).length > 0 ? "MessageSent" : "ChatStarted";
    return Response.json({ object, chat_id, message_id: null });
  });
}

async function startAnew(): Promise<void> {
  sentJobs.length = 0;
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
  ({ accountId } = await accounts.connect(unipile, member, organization, "linkedin"));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  serveDurableObjects();
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  await startAnew();
});

afterEach(async () => {
  await settleBackgroundWork();
  await removeSeededOrganizations();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("one press on Send message (integration)", () => {
  it("sends the text shown to that person, and the lead is contacted", async () => {
    const to = await seedConnected();

    await expect(press(to)).resolves.toMatchObject({
      connection: { address: to.address, isAccepted: false, relation: "connected" },
      first: {
        channel: "direct",
        failure: null,
        sendTo: to.address,
        state: "sent",
        subject: null,
        text: DIRECT_TEXT,
      },
      status: httpStatus.OK,
    });

    const [call, ...others] = firstSends();
    expect(others).toEqual([]);
    await expect(call?.json()).resolves.toEqual({ text: DIRECT_TEXT, users_ids: to.person.id });
    expect(callsTo(unipile, REQUESTS)).toEqual([]);
    await expect(leadState(to.lead.id)).resolves.toEqual({
      sentChannel: "direct",
      sentText: DIRECT_TEXT,
      status: "contacted",
    });
  });

  it("sends once for many presses at the same moment, and for a repeat", async () => {
    const to = await seedConnected();
    const answers = await Promise.all(Array.from({ length: 5 }, async () => press(to)));
    const { first } = await press(to);
    await press(to, first?.pressId);

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => httpStatus.OK));
    expect(firstSends()).toHaveLength(1);
  });

  it.each<[string, Partial<FakePerson>, string]>([
    ["isn't connected", {}, "stranger"],
    ["hasn't accepted", { request: "sent" }, "requested"],
    ["asked the member", { request: "received" }, "asked"],
  ])("sends nothing to someone who %s, and shows that instead", async (_who, change, relation) => {
    const to = await seedConnected({ distance: "SECOND_DEGREE", ...change });

    await expect(press(to)).resolves.toMatchObject({
      connection: { relation },
      first: { failure: null, state: "failed" },
    });
    expect(callsTo(unipile, EVERY_SEND)).toEqual([]);
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "ready" });
  });

  it("can be sent once they are connected", async () => {
    const to = await requested();
    const { first } = await press(to);
    await accounts.receive({ event: unipile.connect(accountId, to.person) });

    await expect(press(to, first?.pressId)).resolves.toMatchObject({
      connection: { isAccepted: true },
      first: { state: "sent" },
    });
    expect(unipile.linkedin.sentBy(accountId).map(({ text }) => text)).toEqual([DIRECT_TEXT]);
  });

  it.each<[string, Partial<SendLeadMessageBody>]>([
    ["other words", { text: "Hi Robin" }],
    ["another person", { address: "https://linkedin.com/in/robin" }],
  ])("sends nothing when the tab shows %s", async (_what, change) => {
    const { lead, ...to } = await seedConnected();
    const response = await web(
      member,
      "POST",
      `/organizations/${lead.organizationId}/leads/${lead.id}/messages/direct/send`,
      seenMessage(to, null, change),
    );

    expect(response.status).toBe(httpStatus.CONFLICT);
    expect(ErrorResponseSchema.parse(await response.json()).message).toBe(errors.MESSAGE_CHANGED);
    expect(callsTo(unipile, EVERY_SEND)).toEqual([]);
  });

  it("sends nothing to a profile on another site", async () => {
    const to = await seedConnected();
    const address = "https://x.com/odalys";
    await prisma.lead.update({ where: { id: to.lead.id }, data: { personKey: address } });

    await expect(press({ ...to, address })).resolves.toEqual({
      connection: null,
      first: undefined,
      status: httpStatus.OK,
    });
    expect(unipile.requests.filter(({ method }) => method === "GET")).toHaveLength(1);
  });

  it("says when LinkedIn refused it, and lets it be tried again", async () => {
    const to = await seedConnected();
    unipile.linkedin.refuseNext({ status: httpStatus.FORBIDDEN, type: "provider/forbidden" });

    const { first } = await press(to);

    expect(first).toMatchObject({ failure: "refused", state: "failed" });
    await expect(press(to, first?.pressId)).resolves.toMatchObject({ first: { state: "sent" } });
  });

  it("lets 20 out in 24 hours from one account, however many are pressed at once", async () => {
    const one = await seedConnected();
    const others = await Promise.all(Array.from({ length: 20 }, async () => seedConnected()));

    const answers = await Promise.all([one, ...others].map(async (to) => press(to)));

    expect(unipile.linkedin.sentBy(accountId)).toHaveLength(20);
    expect(answers.filter(({ first }) => first?.failure === "limit_reached")).toHaveLength(1);
  }, 60_000);
});

describe("a LinkedIn message whose result is unknown (integration)", () => {
  it("is found in the chat, and turns to sent without a second message", async () => {
    const to = await seedConnected();
    lose();
    const { first } = await press(to);
    expect(first).toMatchObject({ canCheck: true, failure: null, state: "unconfirmed" });
    await press(to, first?.pressId);
    await lookAgain(1);

    await expect(lastMessage(to)).resolves.toMatchObject({ kind: "first", state: "sent" });
    expect(firstSends()).toHaveLength(1);
    await expect(leadState(to.lead.id)).resolves.toMatchObject({
      sentText: DIRECT_TEXT,
      status: "contacted",
    });
  });

  it("is never called not found while Unipile knows no chat", async () => {
    const to = await seedConnected();
    unipile.answerNextWith(async () =>
      Response.json({ id: to.person.id, specifics: { network_distance: "FIRST_DEGREE" } }),
    );
    unipile.answerNextWith(async () => Promise.reject(new TypeError("fetch failed")));
    await press(to);
    await lookAgain(15);

    const { pressId, state } = await lastMessage(to);
    expect(state).toBe("unchecked");
    await press(to, pressId);
    expect(firstSends()).toHaveLength(1);
  });

  it("can be sent again once the chat was read and doesn't hold it", async () => {
    const to = await seedConnected();
    unipile.linkedin.addMessage(unipile.linkedin.openChat(accountId, to.person), "", {
      timestamp: "2026-12-01T12:00:00.000Z",
      text: DIRECT_TEXT,
    });
    lose();
    await press(to);
    unipile.linkedin.messages.pop();
    await lookAgain(15);

    const { pressId, state } = await lastMessage(to);
    expect(state).toBe("not_found");
    await Promise.all([press(to, pressId), press(to, pressId)]);
    await expect(lastMessage(to)).resolves.toMatchObject({ state: "sent" });
    expect(firstSends()).toHaveLength(2);
  });

  it("isn't looked for when nobody was found to send it to", async () => {
    const to = await seedConnected();
    await press(to);
    await prisma.leadMessage.updateMany({
      data: { personId: null, state: "sending", threadId: null },
      where: { leadId: to.lead.id },
    });
    unipile.requests.length = 0;
    await lookAgain(15);

    await expect(lastMessage(to)).resolves.toMatchObject({ state: "not_found" });
    expect(unipile.requests).toEqual([]);
  });

  it("is read back at once when LinkedIn gives it no id", async () => {
    const to = await seedConnected();
    unipile.linkedin.hidesMessageIds = true;

    await expect(press(to)).resolves.toMatchObject({ first: { state: "sent" } });

    const [message] = unipile.linkedin.sentBy(accountId);
    await expect(storedMessage(to.lead.id, "direct")).resolves.toMatchObject({
      threadId: message?.chatId,
      unipileMessageId: message?.id,
    });
  });

  it("stays unknown when LinkedIn gives it no id and doesn't show it either", async () => {
    const to = await seedConnected();
    const { id: chat_id } = unipile.linkedin.openChat(accountId, to.person);
    unipile.linkedin.loseNextAnswer(async () => {
      unipile.linkedin.messages.length = 0;
      return Response.json({ object: "ChatStarted", chat_id, message_id: null });
    });

    await expect(press(to)).resolves.toMatchObject({ first: { state: "unconfirmed" } });
    expect(firstSends()).toHaveLength(1);
  });

  it.each(UNREADABLE)(
    "isn't sent twice when LinkedIn took it without an id and its chat answers $status $type",
    async (readBack) => {
      const to = await seedConnected();
      takeWithoutId(to, readBack);
      const { first } = await press(to);
      expect(first).toMatchObject({ canCheck: true, failure: null, state: "unconfirmed" });
      await press(to, first?.pressId);
      await lookAgain(1);

      await expect(lastMessage(to)).resolves.toMatchObject({ kind: "first", state: "sent" });
      expect(firstSends()).toHaveLength(1);
    },
  );
});

describe("what a lead writes on LinkedIn (integration)", () => {
  it("shows under the message, once, and makes the lead replied", async () => {
    const to = await writtenTo();
    const event = await hear(to, ` ${ANSWER}\u202e\u0000`);
    await accounts.receive({ event });

    const { answering, messages } = await client.thread(member, to.lead);
    expect(messages).toMatchObject([
      { kind: "first", state: "sent" },
      {
        attachmentCount: 0,
        channel: "direct",
        direction: "incoming",
        isAutomatic: false,
        sentFrom: to.address,
        state: "received",
        text: ANSWER,
      },
    ]);
    expect(messages).toHaveLength(2);
    expect(answering).toEqual([{ by: "caller", channel: "direct", sendTo: to.address }]);
    await expect(leadState(to.lead.id)).resolves.toMatchObject({ status: "replied" });
    await expect(
      prisma.leadEvent.count({ where: { leadId: to.lead.id, type: "replied" } }),
    ).resolves.toBe(1);
  });

  it("is told by a file when it has no words", async () => {
    const to = await writtenTo();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    const chat = unipile.linkedin.openChat(accountId, to.person);
    const message = unipile.linkedin.addMessage(chat, to.person.id);
    await accounts.receive({ event: unipile.messageEvent(message) });

    await expect(lastMessage(to)).resolves.toMatchObject({ attachmentCount: 1, text: "" });
  });

  it("keeps the > lines they typed, which quote nothing", async () => {
    const to = await writtenTo();
    await hear(to, "Yes\n> 100 invoices a month");

    await expect(lastMessage(to)).resolves.toMatchObject({ text: "Yes\n> 100 invoices a month" });
  });

  it("is answered in the same chat, once, whatever was sent today", async () => {
    const to = await writtenTo();
    await hear(to);
    const body = await answerTo(to, "See https://acme.example");

    const [{ messages }] = await Promise.all([
      client.answer(member, to.lead, body),
      client.answer(member, to.lead, body),
    ]);
    await client.answer(member, to.lead, body);

    expect(messages.map(({ kind }) => kind)).toEqual(["first", "answer", "answer"]);
    await expect(lastMessage(to)).resolves.toMatchObject({
      direction: "outgoing",
      sendTo: to.address,
      state: "sent",
      subject: null,
    });
    const [call, ...others] = callsTo(unipile, ANSWER_SENDS);
    expect(others).toEqual([]);
    expect(call?.url).toContain(unipile.linkedin.openChat(accountId, to.person).id);
    await expect(call?.json()).resolves.toEqual({ text: body.text });

    await hear(to, "Nice");
    await expect(lastMessage(to)).resolves.toMatchObject({ direction: "incoming", text: "Nice" });
  });

  it("proves nothing about an answer nobody knows the result of, which is looked for", async () => {
    const to = await writtenTo();
    await hear(to);
    lose();
    await answer(to, "One moment");
    await expect(lastMessage(to)).resolves.toMatchObject({ canCheck: true, state: "unconfirmed" });
    await lookAgain(1);

    await expect(lastMessage(to)).resolves.toMatchObject({ state: "sent", text: "One moment" });
    expect(callsTo(unipile, ANSWER_SENDS)).toHaveLength(1);
  });

  it.each(UNREADABLE)(
    "isn't answered twice when LinkedIn took it without an id and the chat answers $status $type",
    async (readBack) => {
      const to = await writtenTo();
      await hear(to);
      takeWithoutId(to, readBack);
      const { messages } = await answer(to, "One moment");
      expect(messages.at(-1)).toMatchObject({ failure: null, state: "unconfirmed" });
      await answer(to, "One moment");
      await lookAgain(1);

      await expect(lastMessage(to)).resolves.toMatchObject({ kind: "answer", state: "sent" });
      expect(callsTo(unipile, ANSWER_SENDS)).toHaveLength(1);
    },
  );

  it("isn't answered when their chat is unknown", async () => {
    const to = await writtenTo();
    await hear(to);
    await prisma.leadMessage.updateMany({
      data: { threadId: null },
      where: { direction: "incoming", leadId: to.lead.id },
    });

    const { messages } = await answer(to, "Hi");

    expect(messages.at(-1)).toMatchObject({ failure: "unavailable", state: "failed" });
    expect(callsTo(unipile, ANSWER_SENDS)).toEqual([]);
  });

  it("comes first from someone who accepts and writes, without claiming that we wrote", async () => {
    const to = await requested();
    await accounts.receive({ event: unipile.connect(accountId, to.person) });
    await hear(to, "Thanks for connecting!");

    const { answering, messages } = await client.thread(member, to.lead);
    expect(messages.map(({ direction, kind }) => [direction, kind])).toEqual([
      ["outgoing", "request"],
      ["incoming", "answer"],
    ]);
    expect(answering).toMatchObject([{ by: "caller", channel: "direct" }]);
    await expect(leadState(to.lead.id)).resolves.toEqual({
      sentChannel: null,
      sentText: null,
      status: "replied",
    });
    expect(unipile.linkedin.sentBy(accountId)).toEqual([]);

    await answer(to, "Of course!");
    expect(unipile.linkedin.sentBy(accountId).map(({ text }) => text)).toEqual(["Of course!"]);
  });

  it("goes to the lead who was written last when one person is two leads", async () => {
    const before = await writtenTo({ slug: "odalys-twice" });
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    const { lead } = await seedConnected({ slug: "odalys-twice-again" });
    const after = { ...before, lead };
    await prisma.lead.update({ where: { id: lead.id }, data: { personKey: `${before.address}/` } });
    await press({ ...after, address: `${before.address}/` });
    await hear(before);

    await expect(received(before)).resolves.toHaveLength(0);
    await expect(received(after)).resolves.toHaveLength(1);
  });
});

describe("messages that belong to no lead leave no trace (integration)", () => {
  async function expectNoTrace(
    message: FakeLinkedinMessage,
    change: object = {},
    status: number = httpStatus.OK,
  ): Promise<void> {
    sentJobs.length = 0;
    mockReportError.mockClear();
    const before = await everyStoredWord();
    const event = unipile.messageEvent(message, change);
    let answered = 0;
    const lines = await captureConsoleLines(async () => {
      ({ status: answered } = await accounts.deliver(event));
      await settleBackgroundWork();
    });

    expect(answered).toBe(status);
    expect(event.body).toContain(SECRET);
    expect(sentJobs).toEqual([]);
    expect(lines.join("\n")).not.toContain(SECRET);
    expect(lines.join("\n")).not.toContain(message.senderId);
    expect(JSON.stringify(mockReportError.mock.calls)).not.toContain(SECRET);
    expect(mockReportMessage).not.toHaveBeenCalled();
    await expect(everyStoredWord()).resolves.toBe(before);
  }

  function say(
    personIds: readonly FakePerson[],
    {
      sender = personIds[0],
      ...change
    }: Partial<FakeLinkedinMessage> & { sender?: FakePerson } = {},
    from = accountId,
  ): FakeLinkedinMessage {
    const [person] = personIds;
    const isGroup = personIds.length > 1;

    if (person === undefined || sender === undefined) {
      throw new Error("Nobody says it");
    }

    const chat = isGroup
      ? unipile.linkedin.chatWith(from, personIds, "group")
      : unipile.linkedin.openChat(from, person);

    return unipile.linkedin.addMessage(chat, sender.id, { text: SECRET, ...change });
  }

  beforeEach(() => {
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
  });

  it("from a friend, and from a lead nobody wrote to", async () => {
    const { person } = await seedConnected();

    await expectNoTrace(say([unipile.linkedin.join("a-friend")]));
    await expectNoTrace(say([person]));
    expect(unipile.requests.filter(({ url }) => url.includes("/chats/"))).toEqual([]);
  });

  it("in a group with the lead, whoever writes", async () => {
    const { person } = await writtenTo();
    const friend = unipile.linkedin.join("a-friend");
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expectNoTrace(say([person, friend]));
    await expectNoTrace(say([person, friend], { sender: friend }));
  });

  it.each<[string, object]>([
    ["the member's own", { is_sender: true }],
    ["an event of the chat", { is_event: true }],
    ["hidden", { is_hidden: true }],
    ["deleted", { is_deleted: true }],
    ["older than what Huglead sent", { timestamp: "2026-12-28T11:59:00.000Z" }],
  ])("when it is %s", async (_what, change) => {
    const { person } = await writtenTo();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expectNoTrace(say([person]), change);
  });

  it("for another account, or for one that was disconnected", async () => {
    const { lead, person } = await writtenTo();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    const { accountId: other } = await accounts.connect(
      unipile,
      organization.owner,
      organization,
      "linkedin",
    );
    await expectNoTrace(say([person], {}, other));

    const message = say([person]);
    await prisma.sendingAccount.updateMany({
      data: { connectedAt: null, removedAt: new Date() },
      where: { userId: member.id },
    });
    await expectNoTrace(message);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "contacted" });
  });

  it("after the member disconnected the account, also when they connect it again", async () => {
    const { person } = await writtenTo();
    const { accountId: again } = await accounts.connectAgain(
      unipile,
      member,
      organization,
      accountId,
    );
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expectNoTrace(say([person], {}, again));
  });

  it("from someone who was asked, and isn't the lead any more", async () => {
    const { lead, person } = await requested();
    await prisma.lead.update({
      where: { id: lead.id },
      data: { personKey: "https://linkedin.com/in/robin-instead" },
    });
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expectNoTrace(say([person]));
  });

  it("while nobody can tell whose chat it is, and Unipile brings it again", async () => {
    const to = await requested();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    const message = say([to.person]);
    unipile.failNextWith(BUSY);

    await expectNoTrace(message, {}, httpStatus.INTERNAL_SERVER_ERROR);

    await accounts.receive({ event: unipile.messageEvent(message) });
    await expect(received(to)).resolves.toHaveLength(1);
  });

  it("says nothing of a message that can't be read, but its type", async () => {
    const event = unipile.event("message.new", accountId, { text: SECRET });
    const lines = await captureConsoleLines(async () => {
      expect((await accounts.deliver(event)).status).toBe(httpStatus.BAD_REQUEST);
    });

    expect(lines.join("\n")).not.toContain(SECRET);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "A Unipile event can't be read",
      "error",
      { extra: { type: "message.new" } },
    );
  });

  it("stay with the organization that wrote, when two wrote to one person", async () => {
    const ours = await writtenTo({ slug: "odalys-shared" });
    const other = await seedPaidOrganization();
    const { accountId: otherAccountId } = await accounts.connect(
      unipile,
      other.member,
      other,
      "linkedin",
    );
    const theirs = await seedLinkedinLead(unipile, other, { distance: "FIRST_DEGREE" });
    unipile.linkedin.relate(otherAccountId, ours.person, { distance: "FIRST_DEGREE" });
    await prisma.lead.update({
      where: { id: theirs.lead.id },
      data: { personKey: ours.address },
    });
    await client.message(other.member, theirs.lead, seenMessage(ours));
    await hear(ours);

    await expect(received(ours)).resolves.toHaveLength(1);
    await expect(received(theirs)).resolves.toEqual([]);
    await expect(leadState(theirs.lead.id)).resolves.toMatchObject({ status: "contacted" });
  });
});

describe("requests and first messages in any order (integration)", () => {
  const PRESSES = ["ask", "send"];
  const TROUBLES = ["", ", lost", ", refused"];
  const STEPS = [
    ...PRESSES.flatMap((name) => TROUBLES.map((trouble) => `${name}${trouble}`)),
    "accept",
    "check",
    "hear",
    "look",
    "panel",
    "withdraw",
  ];

  it("send at most once per press, and only on a press", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom(...STEPS), { maxLength: 10 }), async (steps) => {
        await startAnew();
        const to = await seedLinkedinLead(unipile, organization);

        for (const step of steps) {
          const before = callsTo(unipile, EVERY_SEND).length;
          const isPress = PRESSES.some((name) => step.startsWith(name));

          if (step.endsWith("lost")) {
            lose();
          } else if (step.endsWith("refused")) {
            unipile.linkedin.refuseNext({
              status: httpStatus.FORBIDDEN,
              type: "provider/forbidden",
            });
          }

          if (isPress) {
            const kind = step.startsWith("ask") ? "request" : "first";
            const { messages } = await client.thread(member, to.lead);
            const after = messages.find((message) => message.kind === kind)?.pressId ?? null;
            const once = async () =>
              kind === "request"
                ? client.connect(member, to.lead, seenProfile(to, after))
                : client.message(member, to.lead, seenMessage(to, after));
            await Promise.all([once(), once()]);
            await once();
          } else if (step === "accept") {
            await accounts.receive({ event: unipile.connect(accountId, to.person) });
          } else if (step === "hear") {
            await hear(to);
          } else if (step === "look") {
            await lookAgain(15);
          } else if (step === "check") {
            await client.check(member, to.lead, "direct");
          } else if (step === "panel") {
            vi.setSystemTime(Date.now() + time.ONE_DAY);
            await client.linkedin(member, to.lead);
          } else {
            unipile.linkedin.relate(accountId, to.person, { request: null });
          }

          const sends = callsTo(unipile, EVERY_SEND).length - before;
          expect(sends).toBeLessThanOrEqual(isPress ? 1 : 0);
        }
      }),
      { numRuns: 15 },
    );
  }, 180_000);
});
