import { httpStatus, time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failNextSend, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { captureConsoleLines } from "../helpers/console-lines.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import type { ArrivedEmail, FakeEmail } from "../helpers/fake-mailboxes.js";
import type { FakeUnipile, UnipileEvent } from "../helpers/fake-unipile.js";
import {
  ADDRESS,
  answerSeen,
  leadMessageClient,
  leadState,
  lookAfter,
  seedEmailLead,
  storedMessage,
  SUBJECT,
} from "../helpers/lead-email.js";
import {
  endPlan,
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
const { prisma, repositories } = await import("@huglead/db");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { env } = await import("../../src/env.js");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const { answer, conversation, send, thread } = leadMessageClient(web);

const SECRET = "a-private-word";
const SOMEONE = { email: "someone@example.com" };
const COLLEAGUE = "olive@orbit.example";
const OWN_ADDRESS = "ada@example.com";
const OUT_OF_OFFICE = { name: "Auto-Submitted", value: "auto-replied" };

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;
let accountId: string;

function lastSent(): FakeEmail {
  const email = unipile.mailboxes.sent.at(-1);

  if (email === undefined) {
    throw new Error("Nothing was sent");
  }

  return email;
}

function replyHeaders(change: Partial<ArrivedEmail> = {}): ArrivedEmail["headers"] {
  return [{ name: "In-Reply-To", value: lastSent().message_id }, ...(change.headers ?? [])];
}

function toMessageId({ message_id: messageId }: FakeEmail): string {
  return messageId;
}

async function writtenTo(status: "meeting" | "ready" = "ready") {
  const lead = await seedEmailLead(organization, { status });
  await send(member, lead);

  return lead;
}

async function arrive(event: UnipileEvent): Promise<void> {
  await accounts.receive({ event });
}

async function timesReplied(leadId: string): Promise<number> {
  return prisma.leadEvent.count({ where: { leadId, type: "replied" } });
}

async function received(leadId: string) {
  return prisma.leadMessage.findMany({ where: { direction: "incoming", leadId } });
}

async function expectNoTrace(event: UnipileEvent): Promise<void> {
  sentJobs.length = 0;
  let status = 0;
  const lines = await captureConsoleLines(async () => {
    ({ status } = await accounts.deliver(event));
    await settleBackgroundWork();
  });

  expect(status).toBe(httpStatus.OK);
  expect(event.body).toContain(SECRET);
  expect(sentJobs).toEqual([]);
  expect(lines.join("\n")).not.toContain(SECRET);
  expect(mockReportError).not.toHaveBeenCalled();
  expect(mockReportMessage).not.toHaveBeenCalled();
  await expect(everyStoredWord()).resolves.not.toContain(SECRET);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  serveDurableObjects();
  sentJobs.length = 0;
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
  ({ accountId } = await accounts.connect(unipile, member, organization, "email"));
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

describe("an answer to an email from Huglead (integration)", () => {
  it("shows under the message, and makes the lead replied", async () => {
    const lead = await writtenTo();
    vi.setSystemTime(Date.now() + time.ONE_HOUR);

    await arrive(
      unipile.answer(lastSent(), {
        attachments: [{ name: "invoice.pdf" }, { is_inline: true, name: "logo.png" }],
        body_plain:
          "Tell me more\r\n\r\nOn Mon, 28 Dec 2026, Ada <ada@example.com> wrote:\r\n> Hi Tobin,",
        date: "2026-12-28T12:59:30.000Z",
      }),
    );

    const { answering, messages } = await thread(member, lead);
    expect(messages).toMatchObject([
      { direction: "outgoing", kind: "first", sentFrom: null, state: "sent" },
      {
        attachmentCount: 1,
        canCheck: false,
        direction: "incoming",
        isAutomatic: false,
        kind: "answer",
        occurredAt: "2026-12-28T12:59:30.000Z",
        sentFrom: ADDRESS,
        state: "received",
        text: "Tell me more",
      },
    ]);
    expect(answering).toEqual([{ by: "caller", channel: "email", sendTo: ADDRESS }]);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
    await expect(timesReplied(lead.id)).resolves.toBe(1);
  });

  it.each<[string, () => Partial<ArrivedEmail>]>([
    ["its thread alone", () => ({ headers: [], subject: "Something else" })],
    ["In-Reply-To alone", () => ({ subject: "Something else", thread_id: "thread_other" })],
    [
      "a list of references",
      () => ({
        headers: [
          { name: "references", value: `<1@mail.example>\r\n ${lastSent().message_id}` },
          { name: "In-Reply-To", value: "<1@mail.example>" },
        ],
        thread_id: undefined,
      }),
    ],
    [
      "one of hundreds of references",
      () => ({
        headers: [
          {
            name: "References",
            value: Array.from({ length: 300 }, (_, index) =>
              index === 150 ? lastSent().message_id : `<${String(index)}@elsewhere.example>`,
            ).join("\r\n "),
          },
        ],
        thread_id: undefined,
      }),
    ],
  ])("is recognized by %s", async (_name, change) => {
    const lead = await writtenTo();

    await arrive(unipile.answer(lastSent(), change()));

    await expect(received(lead.id)).resolves.toHaveLength(1);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("is recognized by the address and the subject when the provider gave no ids", async () => {
    unipile.mailboxes.answerSendsWith(() => ({}));
    const lead = await writtenTo();
    const { accountId: account } = lastSent();
    const answer = { from: [{ email: "Tobin@Example.com" }], subject: `RE: Re:  ${SUBJECT}` };
    const later = new Date(Date.now() + time.ONE_MINUTE).toISOString();
    const earlier = new Date(Date.now() - time.ONE_MINUTE).toISOString();

    await arrive(unipile.arrive(account, { ...answer, date: earlier }));
    await arrive(unipile.arrive(account, { ...answer, date: later, from: [SOMEONE] }));
    await arrive(unipile.arrive(account, { ...answer, date: later, subject: "Lunch?" }));
    await expect(received(lead.id)).resolves.toEqual([]);

    vi.setSystemTime(Date.now() + time.TWO_MINUTES);
    await arrive(unipile.arrive(account, { ...answer, date: later }));
    await expect(received(lead.id)).resolves.toHaveLength(1);
  });

  it("is recognized after a mail the member wrote to them came back", async () => {
    unipile.mailboxes.answerSendsWith(() => ({}));
    const lead = await writtenTo();
    const ours = lastSent();
    await arrive(unipile.bounce(unipile.mailboxes.keepSent(accountId, ADDRESS)));
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await arrive(unipile.answer(ours));

    await expect(received(lead.id)).resolves.toHaveLength(1);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("proves that an email went out nobody knew the result of", async () => {
    const lead = await seedEmailLead(organization);
    unipile.mailboxes.loseNextAnswer(async () => Promise.reject(new TypeError("fetch failed")));
    await send(member, lead);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await arrive(unipile.answer(lastSent()));

    await expect(storedMessage(lead.id)).resolves.toMatchObject({ state: "sent" });
    await expect(leadState(lead.id)).resolves.toMatchObject({
      sentChannel: "email",
      status: "replied",
    });
    await lookAfter(lead.id, 15);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("shows who wrote when someone else answers, and answers go where they asked", async () => {
    const lead = await writtenTo();

    await arrive(
      unipile.answer(lastSent(), {
        cc: [{ email: ADDRESS }],
        from: [{ display_name: "Olive", email: COLLEAGUE }],
        reply_to: [{ email: OWN_ADDRESS }, { email: "office@example.com" }],
      }),
    );

    const { answering, messages } = await thread(member, lead);
    expect(messages[1]).toMatchObject({ sentFrom: COLLEAGUE });
    expect(answering).toEqual([{ by: "caller", channel: "email", sendTo: "office@example.com" }]);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("is stored as the text it is, whatever it holds", async () => {
    const lead = await writtenTo();
    const text = '<img src="https://evil.example/p.gif"><script>alert(1)</script> [a](https://x.y)';

    await arrive(unipile.answer(lastSent(), { body: text, body_plain: `\u202e${text}\u0000` }));

    const { messages } = await thread(member, lead);
    expect(messages[1]?.text).toBe(text);
  });

  it("is cut to 10,000 characters and shown whole when it is only a quote", async () => {
    const lead = await writtenTo();
    await arrive(unipile.answer(lastSent(), { body_plain: "é".repeat(60_000) }));
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await arrive(unipile.answer(lastSent(), { body_plain: "> Hi Tobin," }));

    const { messages } = await thread(member, lead);
    expect(messages.slice(1).map(({ text }) => text)).toEqual(["é".repeat(10_000), "> Hi Tobin,"]);
  });
});

describe("an answer after the mailbox was connected again (integration)", () => {
  async function connectAgain(): Promise<void> {
    await accounts.connectAgain(unipile, member, organization, accountId);
  }

  it.each([
    ["is kept", async () => undefined],
    [
      "is deleted",
      async () => prisma.sendingAccount.deleteMany({ where: { removedAt: { not: null } } }),
    ],
  ])("shows once and can be answered while the earlier account %s", async (_, change) => {
    const lead = await writtenTo();
    await connectAgain();
    await change();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    const event = unipile.answer(lastSent(), { body_plain: "Tell me more" });

    await arrive(event);
    await arrive(event);

    const { answering, messages } = await thread(member, lead);
    expect(messages.map(({ text }) => text)).toEqual([expect.any(String), "Tell me more"]);
    expect(answering).toMatchObject([{ by: "caller", channel: "email" }]);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
    await expect(timesReplied(lead.id)).resolves.toBe(1);

    await answer(member, lead, answerSeen(messages, "Gladly"));
    expect(unipile.mailboxes.sent).toHaveLength(2);
  });

  it("is stored once, for who wrote last, when two members connected the same mailbox", async () => {
    const lead = await writtenTo();
    const [first] = unipile.mailboxes.sent;
    const { name, user_id } = unipile.accountOf(accountId);
    const mailbox = (await accounts.accounts(member, organization)).find(
      ({ kind }) => kind === "email",
    );
    await accounts.disconnect(member, organization, mailbox?.id ?? "");
    await settleBackgroundWork();
    const shared = { name, user_id };
    const { owner } = organization;
    const { accountId: theirs } = await accounts.connect(
      unipile,
      owner,
      organization,
      "email",
      shared,
    );
    const reply = (text: string) => ({
      body_plain: text,
      from: [{ email: ADDRESS }],
      headers: [{ name: "References", value: unipile.mailboxes.sent.map(toMessageId).join(" ") }],
      message_id: `<${text}@mail.example>`,
      thread_id: first?.thread_id ?? "",
    });
    await arrive(unipile.arrive(theirs, reply("one")));
    const { messages } = await thread(owner, lead);
    await answer(owner, lead, answerSeen(messages, "Gladly"));
    const { accountId: ours } = await accounts.connect(
      unipile,
      member,
      organization,
      "email",
      shared,
    );
    await prisma.sendingAccount.update({
      data: { id: "00000000-0000-4000-8000-000000000000" },
      where: { unipileAccountId: ours },
    });

    for (const text of ["one", "two"]) {
      for (const at of [ours, theirs]) {
        await arrive(unipile.arrive(at, reply(text)));
      }
    }

    const stored = await received(lead.id);
    expect(stored.map(({ text }) => text).toSorted()).toEqual(["one", "two"]);
    await expect(thread(owner, lead)).resolves.toMatchObject({
      answering: [{ by: "caller", channel: "email" }],
      messages: [{}, { text: "one" }, { text: "Gladly" }, { text: "two" }],
    });
  });

  it("isn't stored again when it was before, and is moved to another folder now", async () => {
    const lead = await writtenTo();
    const reply = { message_id: "<answer@mail.example>" };
    await arrive(unipile.answer(lastSent(), reply));
    await prisma.lead.update({ data: { status: "meeting" }, where: { id: lead.id } });
    await connectAgain();

    await arrive(unipile.answer(lastSent(), { ...reply, folders: ["folder_plain"], id: "moved" }));

    await expect(received(lead.id)).resolves.toHaveLength(1);
    await expect(timesReplied(lead.id)).resolves.toBe(1);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "meeting" });
  });
});

describe("mail that belongs to no lead leaves no trace (integration)", () => {
  it.each<[string, () => Partial<ArrivedEmail>]>([
    ["from a stranger", () => ({})],
    ["from the lead about something else", () => ({ from: [{ email: ADDRESS }] })],
    ["with the lead's subject from a stranger", () => ({ subject: `Re: ${SUBJECT}` })],
    [
      "that the member sent",
      () => ({
        folders: ["folder_sent"],
        from: [{ email: "Ada@example.com" }],
        headers: replyHeaders(),
        thread_id: lastSent().thread_id,
        to: [{ email: ADDRESS }],
      }),
    ],
    [
      "that the member is still writing",
      () => ({
        folders: ["folder_drafts"],
        from: [{ email: OWN_ADDRESS }],
        thread_id: lastSent().thread_id,
        to: [{ email: ADDRESS }],
      }),
    ],
    [
      "that the member sent from an alias and then moved",
      () => ({
        folders: ["folder_plain"],
        from: [{ email: "sales@example.com" }],
        thread_id: lastSent().thread_id,
        to: [{ email: ADDRESS }],
      }),
    ],
    [
      "from a colleague who answers only the member after a forward",
      () => ({
        from: [{ email: "noor@agency.example" }],
        headers: [
          { name: "In-Reply-To", value: "<forward@mail.example>" },
          { name: "References", value: `${lastSent().message_id} <forward@mail.example>` },
        ],
        subject: `Re: Fwd: ${SUBJECT}`,
        thread_id: lastSent().thread_id,
      }),
    ],
    [
      "from someone at another domain who got a copy and answers only the member",
      () => ({
        from: [{ email: COLLEAGUE }],
        headers: replyHeaders(),
        subject: `Re: ${SUBJECT}`,
        thread_id: lastSent().thread_id,
      }),
    ],
    ["without a sender", () => ({ from: [], thread_id: lastSent().thread_id })],
  ])("when it comes %s", async (_name, change) => {
    const lead = await writtenTo();
    const mail = { body_plain: SECRET, snippet: SECRET };

    await expectNoTrace(unipile.arrive(accountId, { ...mail, ...change() }));

    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "contacted" });
  });

  it.each(["folder_sent", "folder_drafts"])(
    "when it lies in %s, whoever its sender seems to be",
    async (folder) => {
      const lead = await writtenTo();
      const own = { from: [{ email: ADDRESS }], thread_id: lastSent().thread_id };

      for (const folders of [[folder], ["folder_inbox", folder]]) {
        await arrive(unipile.arrive(accountId, { ...own, body_plain: SECRET, folders }));
      }

      await expect(everyStoredWord()).resolves.not.toContain(SECRET);
      await expect(leadState(lead.id)).resolves.toMatchObject({ status: "contacted" });
      expect(sentJobs).toEqual([]);
    },
  );

  it("when it answers a mail the member wrote to the lead and others, which came back", async () => {
    unipile.mailboxes.answerSendsWith(() => ({}));
    await writtenTo();
    const written = unipile.mailboxes.keepSent(accountId, ADDRESS);
    await arrive(unipile.bounce(written));
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expectNoTrace(
      unipile.answer(written, {
        body_plain: SECRET,
        cc: [{ email: ADDRESS }],
        from: [{ email: COLLEAGUE }],
      }),
    );
  });

  it("when another account, or one that was disconnected, gets it", async () => {
    const lead = await writtenTo();
    const { accountId: other } = await accounts.connect(
      unipile,
      organization.owner,
      organization,
      "email",
    );
    const answer = { body_plain: SECRET, headers: replyHeaders() };
    await expectNoTrace(unipile.arrive(other, { ...answer, thread_id: lastSent().thread_id }));

    const toDisconnected = unipile.arrive(accountId, answer);
    const mailbox = (await accounts.accounts(member, organization)).find(
      ({ kind }) => kind === "email",
    );
    await accounts.disconnect(member, organization, mailbox?.id ?? "");
    await settleBackgroundWork();
    await expectNoTrace(toDisconnected);
    await expect(received(lead.id)).resolves.toEqual([]);
  });

  it("when its account is disconnected before it is stored", async () => {
    const lead = await writtenTo();
    await accounts.deliver(unipile.answer(lastSent(), { body_plain: SECRET }));
    const jobs = sentJobs.splice(0).filter(({ type }) => type === "message.received");
    expect(jobs).toHaveLength(1);
    await prisma.sendingAccount.updateMany({
      data: { connectedAt: null, removedAt: new Date() },
      where: { userId: member.id },
    });

    await deliverJobs(jobs);

    await expect(everyStoredWord()).resolves.not.toContain(SECRET);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "contacted" });
  });

  it("when two leads could have written it", async () => {
    unipile.mailboxes.answerSendsWith(() => ({}));
    await writtenTo();
    await writtenTo();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expectNoTrace(
      unipile.arrive(accountId, {
        body_plain: SECRET,
        from: [{ email: ADDRESS }],
        subject: `Re: ${SUBJECT}`,
      }),
    );
  });
});

describe("an answer that can't be stored at once (integration)", () => {
  const FAILURE = { status: httpStatus.SERVICE_UNAVAILABLE, type: "provider/service_unavailable" };

  async function queued(change: Partial<ArrivedEmail> = {}) {
    await accounts.deliver(unipile.answer(lastSent(), { body_plain: SECRET, ...change }));
    const job = sentJobs.splice(0).find(({ type }) => type === "message.received");

    if (job === undefined) {
      throw new Error("Nothing was queued");
    }

    return job;
  }

  it("is kept when only its folder can't be read and the lead wrote it", async () => {
    const lead = await writtenTo();
    const job = await queued();
    unipile.failNextWith(FAILURE);

    await deliverJobs([job]);

    await expect(received(lead.id)).resolves.toHaveLength(1);
  });

  it("is tried again when someone else wrote it, and never parked with its words", async () => {
    const lead = await writtenTo();
    const job = await queued({ cc: [{ email: ADDRESS }], from: [{ email: COLLEAGUE }] });
    const lines: string[] = [];

    for (const attempt of [1, 4]) {
      unipile.failNextWith(FAILURE);
      lines.push(
        ...(await captureConsoleLines(async () =>
          consumeEngineBatch(batchOf(delivery(`try-${String(attempt)}`, job, attempt))),
        )),
      );
    }

    expect(outcomes.get("try-1")).toEqual({ retryAfterSeconds: 30 });
    expect(outcomes.get("try-4")).toBe("acknowledged");
    expect(lines.join("\n")).not.toContain(SECRET);
    expect(lines.join("\n")).not.toContain(COLLEAGUE);
    expect(JSON.stringify(mockReportError.mock.calls)).not.toContain(SECRET);
    await expect(received(lead.id)).resolves.toEqual([]);

    await deliverJobs([job]);
    await expect(received(lead.id)).resolves.toHaveLength(1);
  });

  it("is sent again by Unipile when it couldn't be queued", async () => {
    const lead = await writtenTo();
    const event = unipile.answer(lastSent());
    failNextSend(new Error("Queue unavailable"));

    expect((await accounts.deliver(event)).status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    await arrive(event);

    await expect(received(lead.id)).resolves.toHaveLength(1);
  });

  it("says nothing of a payload that can't be read, but its type", async () => {
    const event = unipile.event("email.new", accountId, { email: SECRET });

    expect((await accounts.deliver(event)).status).toBe(httpStatus.BAD_REQUEST);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "A Unipile event can't be read",
      "error",
      { extra: { type: "email.new" } },
    );
  });
});

describe("the same answer more than once (integration)", () => {
  it("shows once and is one reply, however and whenever it comes again", async () => {
    const lead = await writtenTo();
    const event = unipile.answer(lastSent(), { message_id: "<answer@mail.example>" });
    const moved = unipile.answer(lastSent(), {
      folders: ["folder_plain"],
      id: "email_moved",
      message_id: "answer@mail.example",
    });

    await Promise.all([accounts.deliver(event), accounts.deliver(event)]);
    await accounts.runJobs();
    await arrive(moved);
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await arrive(moved);

    await expect(received(lead.id)).resolves.toMatchObject([{ unipileMessageId: "email_moved" }]);
    await expect(timesReplied(lead.id)).resolves.toBe(1);
  });

  it("doesn't bring a lead back to replied after the member moved it on", async () => {
    const lead = await writtenTo();
    const event = unipile.answer(lastSent());
    await arrive(event);
    await prisma.lead.update({ data: { status: "rejected" }, where: { id: lead.id } });

    await arrive(event);

    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "rejected" });
  });

  it("tells mails without a Message-ID apart by their id at Unipile", async () => {
    const lead = await writtenTo();
    const nameless = { message_id: "" };

    for (const id of ["email_a", "email_a", "email_b", "", ""]) {
      await arrive(unipile.answer(lastSent(), { ...nameless, id }));
    }

    await expect(received(lead.id)).resolves.toHaveLength(3);
  });

  it("keeps what came later below, when its date says otherwise", async () => {
    const lead = await writtenTo();
    vi.setSystemTime(Date.now() + time.ONE_HOUR);
    await arrive(unipile.answer(lastSent(), { body_plain: "One" }));
    await arrive(unipile.answer(lastSent(), { body_plain: "Two", date: "2020-01-01T00:00:00Z" }));
    await arrive(unipile.answer(lastSent(), { body_plain: "Three", date: "2030-01-01T00:00:00Z" }));
    await arrive(unipile.answer(lastSent(), { body_plain: "Four", date: null }));

    const { messages } = await thread(member, lead);
    expect(messages.slice(1).map(({ text }) => text)).toEqual(["One", "Two", "Three", "Four"]);
    expect(Date.parse(messages[4]?.occurredAt ?? "")).toBeLessThan(Date.now() + time.ONE_SECOND);
  });
});

describe("what an answer does to the lead (integration)", () => {
  it.each([
    { name: "marked by its server", change: { headers: [OUT_OF_OFFICE] } },
    {
      name: "from a mail server",
      change: { cc: [{ email: ADDRESS }], from: [{ email: "MAILER-DAEMON@orbit.example" }] },
    },
  ])("is nothing when it is automatic, $name", async ({ change }) => {
    const lead = await writtenTo();

    await arrive(unipile.answer(lastSent(), change));

    const { answering, messages } = await thread(member, lead);
    expect(messages[1]).toMatchObject({ isAutomatic: true, state: "received" });
    expect(answering).toEqual([]);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "contacted" });
  });

  it("counts for a person whose mail says that it isn't automatic", async () => {
    const lead = await writtenTo();
    const headers = [{ name: "auto-submitted", value: "No; checked" }];

    await arrive(unipile.answer(lastSent(), { headers }));

    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it.each(["meeting", "won"] as const)("leaves a lead in %s", async (status) => {
    const lead = await writtenTo();
    await prisma.lead.update({ data: { status }, where: { id: lead.id } });

    await arrive(unipile.answer(lastSent()));

    await expect(leadState(lead.id)).resolves.toMatchObject({ status });
    await expect(received(lead.id)).resolves.toHaveLength(1);
  });

  it("turns a rejected lead into replied", async () => {
    const lead = await writtenTo();
    const path = `/organizations/${organization.organizationId}/leads/${lead.id}/rejection`;
    const rejected = await web(member, "PUT", path, { reason: null });
    expect(rejected.status).toBe(httpStatus.OK);

    await arrive(unipile.answer(lastSent()));

    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("is the same while the flag is off or the plan ended, and shows afterwards", async () => {
    const lead = await writtenTo();
    env.FEATURE_FLAGS_ON = [];
    await arrive(unipile.answer(lastSent(), { body_plain: "Tell me more" }));
    await expect(conversation(member, lead)).resolves.toMatchObject({
      status: httpStatus.NOT_FOUND,
    });
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });

    env.FEATURE_FLAGS_ON = ["send-from-huglead"];
    await expect(thread(member, lead)).resolves.toMatchObject({
      messages: [{ kind: "first" }, { text: "Tell me more" }],
    });

    await endPlan(organization);
    await arrive(unipile.answer(lastSent(), { body_plain: "Hello?" }));
    await expect(received(lead.id)).resolves.toHaveLength(2);
  });

  it("goes with the lead when the lead is deleted before it is stored", async () => {
    const lead = await writtenTo();
    await accounts.deliver(unipile.answer(lastSent(), { body_plain: SECRET }));
    const { findById } = repositories.leadMessage;
    vi.spyOn(repositories.leadMessage, "findById").mockImplementationOnce(async (id) => {
      const message = await findById.call(repositories.leadMessage, id);
      await prisma.lead.delete({ where: { id: lead.id } });
      return message;
    });

    await accounts.runJobs();

    await expect(everyStoredWord()).resolves.not.toContain(SECRET);
  });
});
