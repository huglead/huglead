import { httpStatus, time } from "@huglead/shared/constants";
import type { SendLeadEmailBody } from "@huglead/shared/validators";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { written } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import type { FakeEmail } from "../helpers/fake-mailboxes.js";
import { type FakeUnipile, offsetHandling, type UnipileEvent } from "../helpers/fake-unipile.js";
import {
  ADDRESS,
  leadMessageClient,
  leadState,
  lookAfter,
  seedEmailLead,
  seenEmail,
  storedMessage,
  SUBJECT,
  TEXT,
  timesContacted,
} from "../helpers/lead-email.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { returnedIds, sendingClient, setUpSending } from "../helpers/sending.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { mockGetSession, mockReportError } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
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
  reportMessage: vi.fn(),
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { readClaim } = await import("../../src/lib/claims.js");
const { cronExpressions, runCron } = await import("../../src/cron.js");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const { check, conversation, markAnswerSent, send, thread } = leadMessageClient(web);

const SENT = { sentChannel: "email", sentText: TEXT, status: "contacted" };
const UNTOUCHED = { sentChannel: null, sentText: null, status: "ready" };

const LOST_ANSWERS = [
  {
    name: "a timeout",
    lose: async () => Promise.reject(new DOMException("Timed out", "TimeoutError")),
  },
  { name: "a cut connection", lose: async () => Promise.reject(new TypeError("fetch failed")) },
  {
    name: "a server error",
    lose: async () => errorAnswer(httpStatus.BAD_GATEWAY, "provider/server_error"),
  },
  {
    name: "a mail server that is busy",
    lose: async () => errorAnswer(httpStatus.TOO_MANY_REQUESTS, "provider/too_many_requests"),
  },
  { name: "a page instead of an answer", lose: async () => new Response("<html></html>") },
  { name: "an answer without a word of sending", lose: async () => Response.json({}) },
  {
    name: "an error in between that isn't Unipile's",
    lose: async () => new Response("Forbidden", { status: httpStatus.FORBIDDEN }),
  },
];

type Lead = Awaited<ReturnType<typeof seedEmailLead>>;

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;
let accountId: string;

function errorAnswer(status: number, type: string): Response {
  return Response.json({ object: "Error", type, status, title: type }, { status });
}

function sendCalls(): number {
  return unipile.requests.filter(({ url }) => url.endsWith("/emails/send")).length;
}

function lookCalls(): Request[] {
  return unipile.requests.filter(({ url }) => url.includes("/folders"));
}

function loseNextAnswer(): void {
  unipile.mailboxes.loseNextAnswer(async () =>
    errorAnswer(httpStatus.INTERNAL_SERVER_ERROR, "api/internal_error"),
  );
}

function refuseNextSend(): void {
  unipile.mailboxes.refuseNextSend({
    status: httpStatus.UNPROCESSABLE_CONTENT,
    type: "provider/unprocessable_entity",
  });
}

function sentLast(): FakeEmail {
  const email = unipile.mailboxes.sent.at(-1);

  if (email === undefined) {
    throw new Error("Nothing was sent");
  }

  return email;
}

async function pressWithoutAnswer() {
  const lead = await seedEmailLead(organization);
  loseNextAnswer();
  await send(member, lead);

  return lead;
}

function keepSentMail(count: number, before = 0): void {
  const date = new Date(Date.now() - before + time.ONE_SECOND);

  for (let index = 0; index < count; index += 1) {
    unipile.mailboxes.keepSent(accountId, "someone@example.com", date);
  }
}

async function pressNotFound() {
  const lead = await pressWithoutAnswer();
  unipile.mailboxes.sent.pop();
  await lookAfter(lead.id, 15);

  return lead;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  serveDurableObjects();
  sentJobs.length = 0;
  mockReportError.mockClear();
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
  ({ accountId } = await accounts.connect(unipile, member, organization, "email"));
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe.each(offsetHandling)(
  "a send whose result is unknown, offset %s (integration)",
  (offsets) => {
    beforeEach(() => {
      unipile.offsets = offsets;
    });

    it.each(LOST_ANSWERS)(
      "is neither sent nor failed after $name, and turns to sent once it is found",
      async ({ lose }) => {
        const lead = await seedEmailLead(organization);
        unipile.mailboxes.loseNextAnswer(lose);

        const { message } = await send(member, lead);
        expect(message).toMatchObject({ canCheck: true, failure: null, state: "unconfirmed" });
        await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

        await expect(
          send(member, lead, seenEmail(message?.pressId ?? null)),
        ).resolves.toMatchObject({
          message: { state: "unconfirmed" },
        });
        await lookAfter(lead.id, 1);

        await expect(conversation(member, lead)).resolves.toMatchObject({
          message: { state: "sent" },
        });
        await expect(leadState(lead.id)).resolves.toEqual(SENT);
        await lookAfter(lead.id, 15);
        await expect(timesContacted(lead.id)).resolves.toBe(1);
        expect(sendCalls()).toBe(1);
      },
    );

    it("keeps its place in the daily limit", async () => {
      await pressWithoutAnswer();
      const [account] = await prisma.sendingAccount.findMany({ where: { userId: member.id } });

      await expect(
        readClaim(`sending:email:${account?.providerUserId ?? ""}:1`),
      ).resolves.not.toBeNull();
    });

    it("asks for the newest of the sent folder's own list, uncached", async () => {
      unipile.mailboxes.folders.unshift(
        ...Array.from({ length: 60 }, (_, index) => ({
          id: `f_${String(index)}`,
          name: "Project",
        })),
      );
      const lead = await pressWithoutAnswer();
      await lookAfter(lead.id, 1);

      const emails = lookCalls().at(-1);
      const url = new URL(emails?.url ?? "");
      expect(url.pathname).toMatch(/\/folders\/folder_sent\/emails$/u);
      expect(Object.fromEntries(url.searchParams)).toEqual({ limit: "50", meta_only: "true" });
      expect(lookCalls().map((call) => call.headers.get("cache-control"))).toEqual([
        "no-cache",
        "no-cache",
        "no-cache",
      ]);
      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { state: "sent" },
      });
    });

    it.each([
      { name: "to someone else", change: { to: [{ email: "someone@example.com" }] } },
      { name: "from before the press", change: { date: "2026-12-28T11:50:00.000Z" } },
      { name: "from another mailbox", change: { accountId: "acc_other" } },
    ])("isn't taken for an email $name", async ({ change }) => {
      const lead = await pressWithoutAnswer();
      Object.assign(unipile.mailboxes.sent[0] ?? {}, change);

      await lookAfter(lead.id, 1);
      await lookAfter(lead.id, 5);
      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { state: "unconfirmed" },
      });
      await lookAfter(lead.id, 15);

      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { state: "not_found" },
      });
      await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    });

    it("isn't taken for the same email to another lead", async () => {
      const other = await seedEmailLead(organization);
      await send(member, other);
      const lead = await pressWithoutAnswer();
      const [theirs] = unipile.mailboxes.sent;
      unipile.mailboxes.sent.splice(1);

      await lookAfter(lead.id, 15);

      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { state: "not_found" },
      });
      await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
      await expect(storedMessage(other.id)).resolves.toMatchObject({
        messageId: theirs?.message_id,
        state: "sent",
      });
    });

    it("is found beside the same email to another lead", async () => {
      const other = await seedEmailLead(organization);
      await send(member, other);
      const lead = await pressWithoutAnswer();
      const [, ours] = unipile.mailboxes.sent;

      await lookAfter(lead.id, 1);

      await expect(storedMessage(lead.id)).resolves.toMatchObject({
        messageId: ours?.message_id,
        state: "sent",
      });
    });

    it("is known not to be there once the look reached an email from before the press", async () => {
      keepSentMail(60, time.ONE_DAY);
      const lead = await pressWithoutAnswer();
      unipile.mailboxes.sent.pop();
      keepSentMail(20);
      await lookAfter(lead.id, 15);

      const { message } = await conversation(member, lead);
      expect(message).toMatchObject({ canCheck: true, state: "not_found" });
      await expect(send(member, lead, seenEmail(message?.pressId ?? null))).resolves.toMatchObject({
        message: { state: "sent" },
      });
      expect(unipile.mailboxes.sentTo(ADDRESS)).toHaveLength(1);
    });

    it("goes to one of two leads that are looked for at the same moment", async () => {
      const leads = [await pressWithoutAnswer(), await pressWithoutAnswer()];
      unipile.mailboxes.sent.splice(1);
      vi.setSystemTime(Date.now() + time.FIFTEEN_MINUTES);
      await deliverJobs(
        sentJobs.splice(0).filter((job) => job.type === "message.look" && job.isLast),
      );

      const states = await Promise.all(leads.map(async ({ id }) => leadState(id)));
      expect(states.filter(({ status }) => status === "contacted")).toHaveLength(1);
    });

    it("recognizes the subject and the address as a mail server writes them", async () => {
      const lead = await pressWithoutAnswer();
      Object.assign(unipile.mailboxes.sent[0] ?? {}, {
        subject: "Your invoicing\r\n question",
        to: [{ display_name: "Tobin", email: "Tobin@Example.com" }],
      });

      await lookAfter(lead.id, 1);
      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { state: "sent" },
      });
    });
  },
);

describe.each(offsetHandling)("a look-up that fails, offset %s (integration)", (offsets) => {
  beforeEach(() => {
    unipile.offsets = offsets;
  });

  it.each([
    {
      name: "Unipile doesn't answer",
      fail: () =>
        unipile.failNextWith({
          status: httpStatus.SERVICE_UNAVAILABLE,
          type: "provider/service_unavailable",
        }),
    },
    {
      name: "there is no folder for sent mail",
      fail: () => unipile.mailboxes.folders.splice(-1),
    },
    {
      name: "the email in question has no address",
      fail: () => Object.assign(unipile.mailboxes.sent[0] ?? {}, { to: undefined }),
    },
    {
      name: "an email to that address since then has another subject",
      fail: () => Object.assign(unipile.mailboxes.sent[0] ?? {}, { subject: "Lunch?" }),
    },
  ])("offers only another check when $name", async ({ fail }) => {
    const lead = await pressWithoutAnswer();
    fail();
    await lookAfter(lead.id, 15);

    const { message } = await conversation(member, lead);
    expect(message).toMatchObject({ canCheck: true, state: "unchecked" });
    await expect(send(member, lead, seenEmail(message?.pressId ?? null))).resolves.toMatchObject({
      message: { state: "unchecked" },
    });
    expect(sendCalls()).toBe(1);
  });

  it("offers only another check after more emails since the press than it can read", async () => {
    keepSentMail(60, time.ONE_DAY);
    const lead = await pressWithoutAnswer();
    unipile.mailboxes.sent.pop();
    keepSentMail(600);
    await lookAfter(lead.id, 15);

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { canCheck: true, state: "unchecked" },
    });
  });

  it("reads only what was sent up to the press once very much was sent after it", async () => {
    keepSentMail(60, time.ONE_DAY);
    const lead = await pressWithoutAnswer();
    const kept = unipile.mailboxes.sent.splice(-1);
    await lookAfter(lead.id, 15);
    vi.setSystemTime(Date.now() + 3 * time.ONE_DAY);
    keepSentMail(600);
    const again = async () => send(member, lead, seenEmail((await storedMessage(lead.id)).pressId));

    unipile.mailboxes.sent.push(...kept);
    await expect(again()).resolves.toMatchObject({ message: { state: "sent" } });
    expect(sendCalls()).toBe(1);
  });

  it.each([
    { count: 300, name: "goes out again once all that was sent since was read", state: "sent" },
    { count: 600, name: "stays unclear while a part of it is unread", state: "unchecked" },
  ])("$name", async ({ count, state }) => {
    keepSentMail(60, time.ONE_DAY);
    const lead = await pressNotFound();
    vi.setSystemTime(Date.now() + 3 * time.ONE_DAY);
    keepSentMail(count);

    const { pressId } = await storedMessage(lead.id);
    await expect(send(member, lead, seenEmail(pressId))).resolves.toMatchObject({
      message: { state },
    });
    expect(unipile.mailboxes.sentTo(ADDRESS)).toHaveLength(state === "sent" ? 1 : 0);
  });

  it("is found when it got its date long after the press, however much was sent since", async () => {
    keepSentMail(60, time.ONE_DAY);
    const lead = await pressWithoutAnswer();
    const [late] = unipile.mailboxes.sent.splice(-1);
    await lookAfter(lead.id, 15);
    vi.setSystemTime(Date.now() + 2 * time.ONE_HOUR);
    unipile.mailboxes.sent.push({ ...(late ?? sentLast()), date: new Date().toISOString() });
    vi.setSystemTime(Date.now() + time.ONE_HOUR);
    keepSentMail(300);

    const { pressId } = await storedMessage(lead.id);
    await expect(send(member, lead, seenEmail(pressId))).resolves.toMatchObject({
      message: { state: "sent" },
    });
    expect(sendCalls()).toBe(1);
  });

  it("finds the second copy of one that was lost twice", async () => {
    keepSentMail(60, time.ONE_DAY);
    const lead = await pressNotFound();
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    loseNextAnswer();
    await send(member, lead, seenEmail((await storedMessage(lead.id)).pressId));
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    keepSentMail(600);

    await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    expect(sendCalls()).toBe(2);
  });

  it("waits for the next look when an earlier one failed", async () => {
    const lead = await pressWithoutAnswer();
    unipile.failNextWith({
      status: httpStatus.SERVICE_UNAVAILABLE,
      type: "provider/service_unavailable",
    });
    await lookAfter(lead.id, 1);
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "unconfirmed" },
    });

    await lookAfter(lead.id, 5);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
  });

  it("can be checked again until it is known", async () => {
    const lead = await pressWithoutAnswer();
    unipile.failNextWith({
      status: httpStatus.SERVICE_UNAVAILABLE,
      type: "provider/service_unavailable",
    });
    await lookAfter(lead.id, 15);

    unipile.failNextWith({
      status: httpStatus.SERVICE_UNAVAILABLE,
      type: "provider/service_unavailable",
    });
    await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "unchecked" } });
    await expect(check(organization.owner, lead)).resolves.toMatchObject({
      message: { canCheck: false, state: "unchecked" },
    });
    await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);

    const looks = lookCalls().length;
    await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    expect(lookCalls()).toHaveLength(looks);
    expect(sendCalls()).toBe(1);
  });

  it("can be marked as sent for a lead who was contacted in another way", async () => {
    const lead = await seedEmailLead(organization, { status: "contacted" });
    loseNextAnswer();
    const { message } = await send(member, lead);
    const mark = async () => markAnswerSent(member, lead, { pressId: message?.pressId ?? "" });
    unipile.mailboxes.sent.length = 0;
    await expect(mark()).resolves.toMatchObject({ messages: [{ state: "unconfirmed" }] });

    unipile.failNextWith({
      status: httpStatus.SERVICE_UNAVAILABLE,
      type: "provider/service_unavailable",
    });
    await lookAfter(lead.id, 15);
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { canCheck: true, state: "unchecked" },
    });

    await expect(mark()).resolves.toMatchObject({ messages: [{ state: "sent" }] });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await settleBackgroundWork();
    expect(sendCalls()).toBe(1);
  });

  it("can be checked when the queue lost every look", async () => {
    const lead = await pressWithoutAnswer();
    vi.setSystemTime(Date.now() + time.THIRTY_MINUTES);

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "unchecked" },
    });
    unipile.mailboxes.sent.length = 0;
    await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "not_found" } });
  });

  it("can't be checked in another mailbox once the first one is disconnected", async () => {
    const lead = await pressWithoutAnswer();
    const mailbox = (await accounts.accounts(member, organization)).find(
      ({ kind }) => kind === "email",
    );
    await accounts.disconnect(member, organization, mailbox?.id ?? "");
    await settleBackgroundWork();
    vi.setSystemTime(Date.now() + time.ONE_SECOND);
    await accounts.connect(unipile, member, organization, "email");
    await lookAfter(lead.id, 15);

    const { message } = await conversation(member, lead);
    expect(message).toMatchObject({ canCheck: false, state: "unchecked" });
    await check(member, lead);
    await send(member, lead, seenEmail(message?.pressId ?? null));
    expect(sendCalls()).toBe(1);
  });

  it("goes on in the same mailbox after it was disconnected and connected again", async () => {
    const lead = await pressWithoutAnswer();
    const looks = sentJobs.splice(0);
    await accounts.connectAgain(unipile, member, organization, accountId);
    sentJobs.push(...looks);
    await lookAfter(lead.id, 15);

    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });
});

describe.each(offsetHandling)(
  "sending again what wasn't found, offset %s (integration)",
  (offsets) => {
    beforeEach(() => {
      unipile.offsets = offsets;
    });

    it("looks once more, and sends nothing when the email turned up", async () => {
      const lead = await pressWithoutAnswer();
      const kept = unipile.mailboxes.sent.splice(0);
      await lookAfter(lead.id, 15);
      unipile.mailboxes.sent.push(...kept);
      const { pressId } = await storedMessage(lead.id);

      await expect(send(member, lead, seenEmail(pressId))).resolves.toMatchObject({
        message: { state: "sent" },
      });
      expect(sendCalls()).toBe(1);
      await expect(leadState(lead.id)).resolves.toEqual(SENT);
    });

    it("sends nothing when that look fails", async () => {
      const lead = await pressNotFound();
      const { pressId } = await storedMessage(lead.id);
      unipile.failNextWith({
        status: httpStatus.SERVICE_UNAVAILABLE,
        type: "provider/service_unavailable",
      });

      await expect(send(member, lead, seenEmail(pressId))).resolves.toMatchObject({
        message: { state: "unchecked" },
      });
      expect(sendCalls()).toBe(1);
    });

    it("sends once more for one of two tabs, and never for another member", async () => {
      await accounts.connect(unipile, organization.owner, organization, "email");
      const lead = await pressNotFound();
      const { pressId } = await storedMessage(lead.id);

      await expect(send(organization.owner, lead, seenEmail(pressId))).resolves.toMatchObject({
        message: { canCheck: false, state: "not_found" },
      });
      expect(sendCalls()).toBe(1);

      await Promise.all([1, 2].map(async () => send(member, lead, seenEmail(pressId))));
      expect(sendCalls()).toBe(2);
      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { state: "sent" },
      });
      await expect(timesContacted(lead.id)).resolves.toBe(1);
    });

    it("still doesn't know about the first one when the second is refused", async () => {
      const lead = await pressNotFound();
      const { pressId } = await storedMessage(lead.id);
      vi.spyOn(repositories.leadMessage, "claimFirst").mockImplementationOnce(async (press) => {
        unipile.failNextWith({
          status: httpStatus.UNPROCESSABLE_CONTENT,
          type: "provider/unprocessable_entity",
        });
        vi.restoreAllMocks();
        return repositories.leadMessage.claimFirst(press);
      });

      await expect(send(member, lead, seenEmail(pressId))).resolves.toMatchObject({
        message: { failure: "refused", state: "not_found" },
      });
      expect(sendCalls()).toBe(2);
    });
  },
);

describe.each(offsetHandling)(
  "another address after a send whose result is unknown, offset %s (integration)",
  (offsets) => {
    beforeEach(() => {
      unipile.offsets = offsets;
    });

    const OTHER = "t.new@example.com";

    async function sendTo(lead: Lead, address: string) {
      await prisma.lead.update({ where: { id: lead.id }, data: { editedEmail: address } });
      const { pressId } = await storedMessage(lead.id);
      return send(member, lead, seenEmail(pressId, { address }));
    }

    async function lostUntilLater(): Promise<{ lead: Lead; showUp: () => void }> {
      const lead = await pressWithoutAnswer();
      const kept = unipile.mailboxes.sent.splice(0);
      await lookAfter(lead.id, 15);
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);

      return { lead, showUp: () => void unipile.mailboxes.sent.push(...kept) };
    }

    it.each<[string, (lead: Lead) => Promise<unknown>]>([
      [
        "is refused",
        async (lead) => {
          refuseNextSend();
          await expect(sendTo(lead, OTHER)).resolves.toMatchObject({
            message: { failure: "refused", sendTo: OTHER, state: "not_found" },
          });
        },
      ],
      [
        "comes back",
        async (lead) => {
          await sendTo(lead, OTHER);
          const [email] = unipile.mailboxes.sentTo(OTHER);

          if (email !== undefined) {
            await accounts.receive({ event: unipile.bounce(email) });
          }
        },
      ],
      [
        "is only the same one in other letters, and is refused",
        async (lead) => {
          refuseNextSend();
          await sendTo(lead, "TOBIN@example.com");
        },
      ],
    ])("still looks for the first one when the second %s", async (_what, sendSecond) => {
      const { lead, showUp } = await lostUntilLater();
      await sendSecond(lead);
      const calls = sendCalls();
      showUp();

      await expect(sendTo(lead, ADDRESS)).resolves.toMatchObject({
        message: { failure: null, state: "sent" },
      });
      expect(sendCalls()).toBe(calls);
      await expect(leadState(lead.id)).resolves.toEqual(SENT);
    });

    it("shows the first one as it was sent when it is found instead of the second", async () => {
      const { lead, showUp } = await lostUntilLater();
      loseNextAnswer();
      await prisma.lead.update({
        where: { id: lead.id },
        data: { editedEmail: OTHER, messages: { email: written("Hi there", "Hello") } },
      });
      const { pressId } = await storedMessage(lead.id);
      await send(
        member,
        lead,
        seenEmail(pressId, { address: OTHER, subject: "Hello", text: "Hi there" }),
      );
      unipile.mailboxes.sent.length = 0;
      showUp();
      await lookAfter(lead.id, 1);

      await expect(conversation(member, lead)).resolves.toMatchObject({
        message: { sendTo: ADDRESS, state: "sent", subject: SUBJECT, text: TEXT },
      });
      await expect(leadState(lead.id)).resolves.toEqual(SENT);
    });

    it("goes back to the first address once that one still isn't there", async () => {
      const { lead } = await lostUntilLater();
      refuseNextSend();
      await sendTo(lead, OTHER);

      await expect(sendTo(lead, ADDRESS)).resolves.toMatchObject({
        message: { sendTo: ADDRESS, state: "sent" },
      });
      expect(unipile.mailboxes.sentTo(ADDRESS)).toHaveLength(1);
    });

    it("can be checked again when that look fails, without calling the second one lost", async () => {
      const { lead } = await lostUntilLater();
      refuseNextSend();
      await sendTo(lead, OTHER);
      unipile.failNextWith({
        status: httpStatus.SERVICE_UNAVAILABLE,
        type: "provider/service_unavailable",
      });

      await expect(sendTo(lead, OTHER)).resolves.toMatchObject({ message: { state: "unchecked" } });
      await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "not_found" } });
      await expect(storedMessage(lead.id)).resolves.toMatchObject({
        lostPresses: [{ sendTo: ADDRESS }],
        unsureSince: null,
      });
    });
  },
);

describe("a third address after a lost email and a bounced one (integration)", () => {
  const SECOND = "t.new@example.com";
  const THIRD = "tobin@work.example";

  type Words = Pick<SendLeadEmailBody, "subject" | "text">;

  const SAME_WORDS: Words = { subject: SUBJECT, text: TEXT };

  async function sendTo(
    user: SessionTestUser,
    lead: Lead,
    address: string,
    { subject, text }: Words = SAME_WORDS,
  ) {
    const messages = { email: written(text, subject) };
    await prisma.lead.update({ where: { id: lead.id }, data: { editedEmail: address, messages } });
    const { pressId } = await storedMessage(lead.id);
    return send(user, lead, seenEmail(pressId, { address, subject, text }));
  }

  async function lostFirst() {
    const lead = await pressWithoutAnswer();
    const first = sentLast();
    const kept = unipile.mailboxes.sent.splice(0);
    await lookAfter(lead.id, 15);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    return { first, lead, showUp: () => void unipile.mailboxes.sent.push(...kept) };
  }

  async function lostAndRefused(words?: Words) {
    const lost = await lostFirst();
    refuseNextSend();
    await sendTo(member, lost.lead, SECOND, words);

    return lost;
  }

  async function lostAndBounced(words?: Words) {
    const lost = await lostFirst();
    await sendTo(member, lost.lead, SECOND, words);
    const [second] = unipile.mailboxes.sentTo(SECOND);

    if (second === undefined) {
      throw new Error("The second email wasn't sent");
    }

    const bounce = async () => accounts.receive({ event: unipile.bounce(second) });
    await bounce();

    return { ...lost, bounce, second };
  }

  async function failLook(user: SessionTestUser, lead: Lead) {
    unipile.failNextWith({
      status: httpStatus.SERVICE_UNAVAILABLE,
      type: "provider/service_unavailable",
    });
    return sendTo(user, lead, THIRD);
  }

  it("offers a check when nobody could look for the first one, and then the third", async () => {
    const { lead } = await lostAndBounced();
    const calls = sendCalls();

    await expect(failLook(member, lead)).resolves.toMatchObject({
      message: { canCheck: true, sendTo: SECOND, state: "unchecked" },
    });
    expect(sendCalls()).toBe(calls);

    await expect(check(member, lead)).resolves.toMatchObject({
      message: { failure: "wrong_address", sendTo: SECOND, state: "bounced" },
    });
    await sendTo(member, lead, SECOND);
    expect(sendCalls()).toBe(calls);
    await expect(sendTo(member, lead, THIRD)).resolves.toMatchObject({
      message: { sendTo: THIRD, state: "sent" },
    });
    expect(unipile.mailboxes.sentTo(THIRD)).toHaveLength(1);
    expect(unipile.mailboxes.sentTo(SECOND)).toHaveLength(1);
  });

  it("sends nothing more when that check finds the first one", async () => {
    const { lead, showUp } = await lostAndBounced();
    await failLook(member, lead);
    const calls = sendCalls();
    showUp();

    await expect(check(member, lead)).resolves.toMatchObject({
      message: { failure: null, sendTo: ADDRESS, state: "sent" },
    });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await sendTo(member, lead, THIRD);
    expect(sendCalls()).toBe(calls);
  });

  it("still knows that the second one came back when that is told again", async () => {
    const { bounce, lead } = await lostAndBounced();
    await failLook(member, lead);
    await bounce();

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { failure: "wrong_address", state: "bounced" },
    });
  });

  it.each([
    ["came back", lostAndBounced],
    ["was refused", lostAndRefused],
  ])("marks the first one as sent, not the second that %s", async (_what, pressBoth) => {
    const { first, lead } = await pressBoth();
    await failLook(member, lead);
    const { pressId } = await storedMessage(lead.id);
    const calls = sendCalls();

    await expect(markAnswerSent(member, lead, { pressId })).resolves.toMatchObject({
      messages: [{ failure: null, sendTo: ADDRESS, state: "sent" }],
    });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    expect(sendCalls()).toBe(calls);

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await accounts.receive({ event: unipile.answer(first) });
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it.each([
    ["was refused", lostAndRefused],
    ["came back", lostAndBounced],
  ])(
    "takes an answer from the second address, which %s, for one to the first one",
    async (_what, pressBoth) => {
      unipile.mailboxes.answerSendsWith(() => ({}));
      const { lead } = await pressBoth({ subject: SUBJECT, text: "Hi again" });
      await expect(storedMessage(lead.id)).resolves.toMatchObject({
        sendTo: SECOND,
        text: "Hi again",
      });
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);

      await accounts.receive({
        event: unipile.arrive(accountId, {
          from: [{ email: SECOND }],
          subject: `Re: ${SUBJECT}`,
        }),
      });

      const { messages } = await thread(member, lead);
      expect(messages).toMatchObject([
        { failure: null, sendTo: ADDRESS, state: "sent", text: TEXT },
        { sentFrom: SECOND, state: "received" },
      ]);
      await expect(storedMessage(lead.id)).resolves.toMatchObject({ lostPresses: [] });
      await expect(leadState(lead.id)).resolves.toEqual({ ...SENT, status: "replied" });
    },
  );

  it("still doesn't know about the first one when the second, which came back, is answered", async () => {
    const { lead, second } = await lostAndBounced();
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await accounts.receive({ event: unipile.answer(second) });

    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
    await expect(storedMessage(lead.id)).resolves.toMatchObject({
      lostPresses: [{ sendTo: ADDRESS }],
      sendTo: SECOND,
      state: "bounced",
    });
  });

  it("keeps what a look found while the first one was being marked as sent", async () => {
    const { first, lead, showUp } = await lostAndRefused();
    await failLook(member, lead);
    const { pressId } = await storedMessage(lead.id);
    const { bringBack } = repositories.leadMessage;
    vi.spyOn(repositories.leadMessage, "bringBack").mockImplementationOnce(async (...press) => {
      showUp();
      await check(member, lead);
      return bringBack.apply(repositories.leadMessage, press);
    });

    await expect(markAnswerSent(member, lead, { pressId })).resolves.toMatchObject({
      messages: [{ sendTo: ADDRESS, state: "sent" }],
    });
    await expect(storedMessage(lead.id)).resolves.toMatchObject({ messageId: first.message_id });
    await expect(timesContacted(lead.id)).resolves.toBe(1);
  });

  it("knows which one came back after the first one was marked as sent", async () => {
    const { bounce, first, lead } = await lostAndBounced();
    await failLook(member, lead);
    const { pressId } = await storedMessage(lead.id);
    await markAnswerSent(member, lead, { pressId });

    await bounce();
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { sendTo: ADDRESS, state: "sent" },
    });

    await accounts.receive({ event: unipile.bounce(first) });
    const calls = sendCalls();
    await expect(sendTo(member, lead, SECOND)).resolves.toMatchObject({
      message: { failure: "wrong_address", sendTo: SECOND, state: "bounced" },
    });
    expect(sendCalls()).toBe(calls);
  });

  it("gets the third from the same mailbox after it was connected again", async () => {
    const { lead } = await lostAndBounced();
    await accounts.connectAgain(unipile, member, organization, accountId);

    await expect(sendTo(member, lead, THIRD)).resolves.toMatchObject({
      message: { sendTo: THIRD, state: "sent" },
    });
    expect(unipile.mailboxes.sentTo(THIRD)).toHaveLength(1);
  });

  it("goes back to the first one after very much was sent since", async () => {
    keepSentMail(60, time.ONE_DAY);
    const lead = await pressNotFound();
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    refuseNextSend();
    await sendTo(member, lead, SECOND);
    keepSentMail(300);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expect(sendTo(member, lead, ADDRESS)).resolves.toMatchObject({
      message: { sendTo: ADDRESS, state: "sent" },
    });
    expect(unipile.mailboxes.sentTo(ADDRESS)).toHaveLength(1);
  });

  it("sends no second copy to an address it came back from, after another one", async () => {
    const lead = await pressWithoutAnswer();
    const first = unipile.mailboxes.sent.splice(0);
    await lookAfter(lead.id, 15);
    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    loseNextAnswer();
    await sendTo(member, lead, ADDRESS);
    const [again] = unipile.mailboxes.sentTo(ADDRESS);
    unipile.mailboxes.sent.unshift(...first);
    await lookAfter(lead.id, 1);
    await accounts.receive({ event: unipile.bounce(again ?? sentLast()) });
    refuseNextSend();
    await expect(sendTo(member, lead, SECOND)).resolves.toMatchObject({
      message: { failure: "refused", sendTo: SECOND },
    });
    const calls = sendCalls();

    await expect(sendTo(member, lead, ADDRESS)).resolves.toMatchObject({
      message: { failure: "wrong_address", sendTo: ADDRESS, state: "bounced" },
    });

    expect(sendCalls()).toBe(calls);
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(sendTo(member, lead, THIRD)).resolves.toMatchObject({
      message: { sendTo: THIRD, state: "sent" },
    });
  });

  it("still knows an address it came back from after the first one was found", async () => {
    const { lead, showUp } = await lostAndBounced();
    showUp();
    await expect(sendTo(member, lead, THIRD)).resolves.toMatchObject({
      message: { sendTo: ADDRESS, state: "sent" },
    });
    await accounts.receive({ event: unipile.bounce(sentLast()) });
    const calls = sendCalls();

    await expect(sendTo(member, lead, SECOND.toUpperCase())).resolves.toMatchObject({
      message: { failure: "wrong_address", state: "bounced" },
    });

    expect(sendCalls()).toBe(calls);
  });

  it("tells a teammate that it isn't clear, and sends nothing", async () => {
    await accounts.connect(unipile, organization.owner, organization, "email");
    const { lead } = await lostAndBounced();
    const calls = sendCalls();

    await expect(sendTo(organization.owner, lead, THIRD)).resolves.toMatchObject({
      message: { canCheck: false, state: "unchecked" },
    });
    expect(sendCalls()).toBe(calls);
    await expect(check(member, lead)).resolves.toMatchObject({ message: { state: "bounced" } });
  });
});

describe("a bounced email (integration)", () => {
  function bounceEvent(change: object = {}, type?: string | null): UnipileEvent {
    const [email] = unipile.mailboxes.sent;

    if (email === undefined) {
      throw new Error("Nothing was sent");
    }

    return unipile.bounce({ ...email, ...change }, type);
  }

  async function bounce(change: object = {}, type?: string | null): Promise<void> {
    await accounts.receive({ event: bounceEvent(change, type) });
  }

  it.each([
    { failure: "wrong_address", type: "no_such_recipient" },
    { failure: "wrong_address", type: "user_not_local" },
    { failure: "wrong_address", type: "mailbox_name_not_allowed" },
    { failure: "came_back", type: "spam_content" },
    { failure: "came_back", type: "mailbox_over_quota" },
    { failure: "came_back", type: "rate_limited" },
    { failure: "came_back", type: "something_new" },
    { failure: "came_back", type: null },
  ])("blames the address only for a reason like that: $type", async ({ failure, type }) => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    await bounce({}, type);
    vi.setSystemTime(Date.now() + time.ONE_DAY);

    for (const user of [member, organization.owner]) {
      await expect(conversation(user, lead)).resolves.toMatchObject({
        message: { failure, state: "bounced" },
      });
    }
  });

  it("brings the lead back to Ready, and can go to another address alone", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    await bounce();
    await bounce();

    const { message } = await conversation(member, lead);
    expect(message).toMatchObject({ state: "bounced" });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(timesContacted(lead.id)).resolves.toBe(0);

    const after = message?.pressId ?? null;
    await send(member, lead, seenEmail(after));
    expect(sendCalls()).toBe(1);

    const address = "t.new@example.com";
    await prisma.lead.update({ where: { id: lead.id }, data: { editedEmail: address } });
    await expect(send(member, lead, seenEmail(after, { address }))).resolves.toMatchObject({
      message: { sendTo: address, state: "sent" },
    });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it.each([
    { name: "without the brackets", change: (id: string) => ({ message_id: id.slice(1, -1) }) },
    { name: "with the brackets", change: (id: string) => ({ message_id: id }) },
  ])("is recognized by a Message-ID $name", async ({ change }) => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    await bounce(change(unipile.mailboxes.sent[0]?.message_id ?? ""));

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "bounced" },
    });
  });

  it("is recognized after the mailbox was connected again, and not before", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    const { name, user_id } = unipile.accountOf(accountId);
    const mailbox = (await accounts.accounts(member, organization)).find(
      ({ kind }) => kind === "email",
    );
    await accounts.disconnect(member, organization, mailbox?.id ?? "");
    await settleBackgroundWork();
    vi.setSystemTime(Date.now() + time.ONE_SECOND);
    const link = await accounts.link(member, organization, "email");
    const login = unipile.logIn(link, { name, user_id });
    await accounts.receive(login);
    await bounce({ accountId: login.accountId });
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });

    await accounts.confirm(member, organization, returnedIds(login.returnUrl));
    await bounce({ accountId: login.accountId });

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "bounced" },
    });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
  });

  it("is recognized by its address when the provider gave no Message-ID", async () => {
    unipile.mailboxes.answerSendsWith(() => ({}));
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    await bounce({ to: [{ email: "Other@example.com" }] });
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });

    await bounce({ to: [{ email: "Tobin@example.com" }] });
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "bounced" },
    });
  });

  it("takes the lead back when it bounces before the lead is marked contacted", async () => {
    const lead = await seedEmailLead(organization);
    const { markSent } = repositories.leadMessage;
    vi.spyOn(repositories.leadMessage, "markSent").mockImplementationOnce(async (press, ids) => {
      const isSent = await markSent.call(repositories.leadMessage, press, ids);
      await repositories.leadMessage.markBounced(press, "wrong_address");
      return isSent;
    });

    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "bounced" } });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(timesContacted(lead.id)).resolves.toBe(0);
  });

  it("tells what became of an email nobody knew the result of", async () => {
    const lead = await pressWithoutAnswer();
    await bounce();
    await lookAfter(lead.id, 15);

    const { message } = await conversation(member, lead);
    expect(message).toMatchObject({ state: "bounced" });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);
    await send(member, lead, seenEmail(message?.pressId ?? null));
    expect(sendCalls()).toBe(1);
  });

  it("leaves a lead alone that went on since", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    await prisma.lead.update({ where: { id: lead.id }, data: { status: "meeting" } });
    await bounce();

    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { state: "bounced" },
    });
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "meeting" });
  });

  it("is taken once when the queue delivers it again", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    const { id: leadMessageId, pressId } = await storedMessage(lead.id);
    await deliverJobs([{ type: "message.bounced", failure: "came_back", leadMessageId, pressId }]);
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

    const path = `/organizations/${organization.organizationId}/leads/${lead.id}/sent`;
    await web(member, "PUT", path, { channel: "email", text: TEXT });
    await deliverJobs([{ type: "message.bounced", failure: "came_back", leadMessageId, pressId }]);
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("says nothing about a press that came after it", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    const { id: leadMessageId } = await storedMessage(lead.id);
    const pressId = crypto.randomUUID();
    await deliverJobs([{ type: "message.bounced", failure: "came_back", leadMessageId, pressId }]);

    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("of the member's own mail leaves no trace", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    sentJobs.length = 0;

    const response = await accounts.deliver(bounceEvent({ message_id: "<own@mail.example>" }));

    expect(response.status).toBe(httpStatus.OK);
    expect(sentJobs).toEqual([]);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
  });
});

describe("one press leads to at most one send call (integration)", () => {
  const STEPS = [
    "bounce",
    "check",
    "cron",
    "jobs",
    "press",
    "press, lost",
    "press, refused",
    "repeat",
    "wait",
  ] as const;

  async function runStep(step: Exclude<(typeof STEPS)[number], `press${string}` | "repeat">) {
    switch (step) {
      case "bounce":
        await Promise.all(
          unipile.mailboxes.sent.map(async (email) => accounts.deliver(unipile.bounce(email))),
        );
        break;
      case "cron":
        await Promise.allSettled([runCron(cronExpressions.everyFiveMinutes)]);
        break;
      case "jobs":
        await deliverJobs(sentJobs.splice(0));
        break;
      case "wait":
        vi.setSystemTime(Date.now() + time.THIRTY_MINUTES);
        break;
    }
  }

  it("whatever happens in between, and no job, webhook or cron ever sends", async () => {
    const runs = fc.array(fc.constantFrom(...STEPS), { maxLength: 12, minLength: 2 });

    await fc.assert(
      fc.asyncProperty(runs, async (run) => {
        const lead = await seedEmailLead(organization);
        const callsAfter = new Map<string | null, number>();
        sentJobs.length = 0;
        unipile.mailboxes.sent.length = 0;
        let seen = seenEmail();

        for (const step of run) {
          const before = sendCalls();

          if (step === "check") {
            await check(member, lead);
          } else if (step === "repeat") {
            await send(member, lead, seen);
          } else if (step === "press" || step === "press, lost" || step === "press, refused") {
            const { message } = await conversation(member, lead);
            seen = seenEmail(message?.pressId ?? null);

            if (step === "press, lost") {
              loseNextAnswer();
            } else if (step === "press, refused") {
              unipile.failNextWith({
                status: httpStatus.UNPROCESSABLE_CONTENT,
                type: "provider/unprocessable_entity",
              });
            }

            await Promise.all([send(member, lead, seen), send(member, lead, seen)]);
          } else {
            await runStep(step);
          }

          const calls = sendCalls() - before;

          if (step === "repeat" || step.startsWith("press")) {
            callsAfter.set(seen.after, (callsAfter.get(seen.after) ?? 0) + calls);
            expect(callsAfter.get(seen.after)).toBeLessThanOrEqual(1);
          } else {
            expect(calls).toBe(0);
          }
        }
      }),
      { numRuns: 15 },
    );
  }, 180_000);
});
