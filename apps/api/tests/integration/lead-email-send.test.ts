import { LeadMessageFailure } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { ErrorResponseSchema, LeadResponseSchema } from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCampaign, changeProduct } from "../helpers/campaign-product.js";
import { failNextSend, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { failNextObjectCall, serveDurableObjects } from "../helpers/durable-objects.js";
import { seedLead, seedTemplates, storedLead, written } from "../helpers/engine-leads.js";
import type { FakeUnipile } from "../helpers/fake-unipile.js";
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
  endPlan,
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
const { env } = await import("../../src/env.js");
const { readClaim } = await import("../../src/lib/claims.js");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const { check, conversation, send } = leadMessageClient(web);

const SENT = { sentChannel: "email", sentText: TEXT, status: "contacted" };
const UNTOUCHED = { sentChannel: null, sentText: null, status: "ready" };

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;

function sendCalls(): Request[] {
  return unipile.requests.filter(({ url }) => url.endsWith("/emails/send"));
}

async function mailbox(user = member): Promise<string> {
  return (await accounts.connect(unipile, user, organization, "email")).accountId;
}

async function mailboxState(user = member): Promise<string | undefined> {
  const listed = await accounts.accounts(user, organization);
  return listed.find(({ kind }) => kind === "email")?.state;
}

async function connectAgain(): Promise<void> {
  const { id, providerUserId } = await prisma.sendingAccount.findFirstOrThrow({
    where: { connectedAt: { not: null }, userId: member.id },
  });
  await accounts.disconnect(member, organization, id);
  await settleBackgroundWork();
  vi.setSystemTime(Date.now() + time.ONE_SECOND);
  const link = await accounts.link(member, organization, "email");
  const login = unipile.logIn(link, { user_id: providerUserId ?? "" });
  await accounts.receive(login);
  await accounts.confirm(member, organization, returnedIds(login.returnUrl));
}

function holdNextSend(): { arrived: Promise<void>; release: () => void } {
  const arrived = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  unipile.mailboxes.loseNextAnswer(async () => {
    arrived.resolve();
    await released.promise;
    return Response.json({ object: "EmailSent", id: "email_held", message_id: "<held@example>" });
  });

  return { arrived: arrived.promise, release: released.resolve };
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

describe("one press on Send email (integration)", () => {
  it("sends what was seen from the member's mailbox and marks the lead contacted", async () => {
    const accountId = await mailbox();
    const lead = await seedEmailLead(organization);

    await expect(send(member, lead)).resolves.toMatchObject({
      message: { canCheck: true, failure: null, sendTo: ADDRESS, state: "sent", text: TEXT },
      status: httpStatus.OK,
    });

    const [call] = sendCalls();
    expect(call?.url).toBe(`https://api.unipile.com/v2/${accountId}/emails/send`);
    await expect(call?.json()).resolves.toEqual({
      to: [{ email: ADDRESS }],
      subject: SUBJECT,
      plain_text: TEXT,
    });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await expect(timesContacted(lead.id)).resolves.toBe(1);

    const [email] = unipile.mailboxes.sent;
    await expect(storedMessage(lead.id)).resolves.toMatchObject({
      messageId: email?.message_id,
      threadId: email?.thread_id,
      unipileMessageId: email?.id,
    });
  });

  it("shows the sent email with its subject after the lead's message was written anew", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    await send(member, lead);
    await prisma.lead.update({
      data: { messages: { email: written("Hi again", "Another subject") } },
      where: { id: lead.id },
    });

    const response = await web(
      member,
      "GET",
      `/organizations/${lead.organizationId}/leads/${lead.id}`,
    );
    const { data } = LeadResponseSchema.parse(await response.json());

    expect(data.messages).toMatchObject([
      { channel: "email", sent: true, subject: SUBJECT, text: TEXT },
    ]);
  });

  it.each([
    { name: "an empty id", ids: { id: "", message_id: "<1@mail.example>" } },
    { name: "no ids at all", ids: {} },
  ])("counts as sent when the answer has $name", async ({ ids }) => {
    await mailbox();
    unipile.mailboxes.answerSendsWith(() => ids);
    const lead = await seedEmailLead(organization);

    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(storedMessage(lead.id)).resolves.toMatchObject({
      messageId: ids.message_id ?? null,
      threadId: null,
      unipileMessageId: null,
    });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("stays sent when its thread can't be read afterwards", async () => {
    await mailbox();
    unipile.mailboxes.answerSendsWith(({ message_id }) => ({ id: "email_gone", message_id }));
    const lead = await seedEmailLead(organization);

    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    expect(mockReportError).toHaveBeenCalledOnce();
  });

  it("writes to a lead already contacted elsewhere without moving it", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization, { status: "meeting" });

    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "meeting" });
  });
});

describe("a press that comes twice (integration)", () => {
  it("sends once for many presses at the same moment, and records one contact", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);

    const answers = await Promise.all(Array.from({ length: 6 }, async () => send(member, lead)));

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => httpStatus.OK));
    expect(sendCalls()).toHaveLength(1);
    await expect(timesContacted(lead.id)).resolves.toBe(1);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
  });

  it("answers another tab and another member with the state, while the first is still sending", async () => {
    await mailbox();
    await mailbox(organization.owner);
    const lead = await seedEmailLead(organization);
    const { arrived, release } = holdNextSend();
    const first = web(
      member,
      "POST",
      `/organizations/${lead.organizationId}/leads/${lead.id}/messages/email/send`,
      seenEmail(),
    );
    await arrived;

    for (const user of [member, organization.owner]) {
      const response = await web(
        user,
        "POST",
        `/organizations/${lead.organizationId}/leads/${lead.id}/messages/email/send`,
        seenEmail(),
      );
      await expect(response.json()).resolves.toMatchObject({
        data: { messages: [{ canCheck: user === member, state: "sending" }] },
      });
    }

    release();
    await first;
    expect(sendCalls()).toHaveLength(1);
    await expect(conversation(organization.owner, lead)).resolves.toMatchObject({
      message: { state: "sent" },
    });
  });

  it("sends nothing for a repeat of an older request, whatever became of it", async () => {
    await mailbox();
    const refused = await seedEmailLead(organization);
    unipile.failNextWith({
      status: httpStatus.UNPROCESSABLE_CONTENT,
      type: "provider/unprocessable_entity",
    });
    await send(member, refused);
    const sent = await seedEmailLead(organization);
    await send(member, sent);

    await expect(send(member, refused)).resolves.toMatchObject({ message: { state: "failed" } });
    await expect(send(member, sent)).resolves.toMatchObject({ message: { state: "sent" } });
    expect(sendCalls()).toHaveLength(2);
  });
});

describe("a message that changed since it was seen (integration)", () => {
  it.each([
    { name: "text", seen: { text: "Hi" } },
    { name: "subject", seen: { subject: "Hello" } },
    { name: "address", seen: { address: "old@example.com" } },
  ])("isn't sent when the $name is another one", async ({ seen }) => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    const response = await web(
      member,
      "POST",
      `/organizations/${lead.organizationId}/leads/${lead.id}/messages/email/send`,
      seenEmail(null, seen),
    );

    expect(response.status).toBe(httpStatus.CONFLICT);
    expect(ErrorResponseSchema.parse(await response.json()).message).toBe(errors.MESSAGE_CHANGED);
    expect(sendCalls()).toEqual([]);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: undefined });
  });

  it("is the template of the lead's own campaign, not of another one", async () => {
    await mailbox();
    const { productId } = await seedEmailLead(organization);
    const studios = await changeProduct(productId, { messageMode: "template" });
    await seedTemplates(studios);
    const clinics = await addCampaign(studios, { messageMode: "template" });
    const template = { fixedSubject: SUBJECT, fixedText: TEXT };
    await repositories.messageTemplate.saveFixedText(clinics.campaignId, template);
    const forStudios = { ...template, fixedText: "Hi, do you run a studio?" };
    await repositories.messageTemplate.saveFixedText(studios.campaignId, forStudios);
    const lead = await seedLead(clinics, { lead: { editedEmail: ADDRESS, status: "ready" } });

    const seenInStudios = seenEmail(null, { text: forStudios.fixedText });
    await expect(send(member, lead, seenInStudios)).resolves.toMatchObject({
      status: httpStatus.CONFLICT,
    });
    expect(sendCalls()).toEqual([]);

    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("isn't sent again after someone marked it as sent by hand", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    const marked = await web(
      member,
      "PUT",
      `/organizations/${lead.organizationId}/leads/${lead.id}/sent`,
      { channel: "email", text: TEXT },
    );
    expect(marked.status).toBe(httpStatus.OK);

    await expect(send(member, lead)).resolves.toMatchObject({
      message: undefined,
      status: httpStatus.OK,
    });
    expect(sendCalls()).toEqual([]);
  });
});

describe("a refused email (integration)", () => {
  it.each([
    {
      failure: "refused",
      status: httpStatus.UNPROCESSABLE_CONTENT,
      type: "provider/unprocessable_entity",
    },
    { failure: "unavailable", status: httpStatus.TOO_MANY_REQUESTS, type: "api/too_many_requests" },
    { failure: "unavailable", status: httpStatus.FORBIDDEN, type: "api/inactive_subscription" },
  ] as const)(
    "leaves the lead alone after $type, says why, and can be sent with a new press",
    async ({ failure, ...refusal }) => {
      await mailbox();
      const lead = await seedEmailLead(organization);
      unipile.failNextWith(refusal);

      const { message } = await send(member, lead);
      expect(message).toMatchObject({ failure, state: "failed" });
      await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

      await expect(send(member, lead, seenEmail(message?.pressId ?? null))).resolves.toMatchObject({
        message: { failure: null, state: "sent" },
      });
      expect(sendCalls()).toHaveLength(2);
      await expect(leadState(lead.id)).resolves.toEqual(SENT);
    },
  );

  it("says why only to who pressed, and forgets a passing reason", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    unipile.failNextWith({ status: httpStatus.TOO_MANY_REQUESTS, type: "api/too_many_requests" });
    await send(member, lead);

    await expect(conversation(organization.owner, lead)).resolves.toMatchObject({
      message: { failure: null, state: "failed" },
    });
    vi.setSystemTime(Date.now() + time.ONE_HOUR);
    await expect(conversation(member, lead)).resolves.toMatchObject({
      message: { failure: null, state: "failed" },
    });
  });

  it("asks to log in again when the mailbox was signed out", async () => {
    const accountId = await mailbox();
    const lead = await seedEmailLead(organization);
    unipile.failNextWith({
      status: httpStatus.UNAUTHORIZED,
      type: "provider/invalid_authorization",
    });

    const { message } = await send(member, lead);

    expect(message).toMatchObject({ failure: null, state: "failed" });
    await expect(storedMessage(lead.id)).resolves.toMatchObject({
      failure: LeadMessageFailure.signed_out,
    });
    await expect(mailboxState()).resolves.toBe("signed_out");
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

    await expect(send(member, lead, seenEmail(message?.pressId ?? null))).resolves.toMatchObject({
      message: { state: "failed" },
    });
    expect(sendCalls()).toHaveLength(1);

    const link = await accounts.link(member, organization, "email");
    await accounts.receive(unipile.logIn(link));
    expect(unipile.accounts.has(accountId)).toBe(true);
    await expect(send(member, lead, seenEmail(message?.pressId ?? null))).resolves.toMatchObject({
      message: { state: "sent" },
    });
  });

  it("notices that Unipile no longer has the account", async () => {
    const accountId = await mailbox();
    unipile.accounts.delete(accountId);
    const lead = await seedEmailLead(organization);

    await expect(send(member, lead)).resolves.toMatchObject({
      message: { failure: "unavailable", state: "failed" },
    });
    await accounts.runJobs();
    await expect(mailboxState()).resolves.toBe("not_connected");
  });
});

describe("who can send (integration)", () => {
  it("sends nothing without a mailbox, with a signed-out one, or with another member's", async () => {
    const lead = await seedEmailLead(organization);
    await expect(send(member, lead)).resolves.toEqual({
      message: undefined,
      status: httpStatus.OK,
    });

    const accountId = await mailbox(organization.owner);
    await expect(send(member, lead)).resolves.toMatchObject({ message: undefined });

    await accounts.receive({ event: unipile.change(accountId, { status: "disconnected" }) });
    await expect(send(organization.owner, lead)).resolves.toMatchObject({ message: undefined });
    expect(sendCalls()).toEqual([]);
  });

  it("sends nothing from an account that was disconnected or replaced since", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    const { findConnected } = repositories.sendingAccount;
    vi.spyOn(repositories.sendingAccount, "findConnected").mockImplementationOnce(async (login) => {
      const account = await findConnected.call(repositories.sendingAccount, login);
      await repositories.sendingAccount.release(login, new Date());
      return account;
    });

    await expect(send(member, lead)).resolves.toMatchObject({ message: undefined });
    expect(sendCalls()).toEqual([]);
  });

  it("finishes a press once, when the feature or the plan ends in the middle", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    const { arrived, release } = holdNextSend();
    const pressed = send(member, lead);
    await arrived;
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = undefined;
    await endPlan(organization);
    release();

    await expect(pressed).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(send(member, lead)).resolves.toMatchObject({
      status: httpStatus.PAYMENT_REQUIRED,
    });
    expect(sendCalls()).toHaveLength(1);
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
  });

  it("answers 404 on every route while the feature is off", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = undefined;

    await expect(conversation(member, lead)).resolves.toMatchObject({
      status: httpStatus.NOT_FOUND,
    });
    await expect(send(member, lead)).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    await expect(check(member, lead)).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    expect(sendCalls()).toEqual([]);
  });

  it("knows no lead of another organization", async () => {
    await mailbox();
    const { id } = await seedEmailLead(await seedPaidOrganization());
    const { organizationId } = organization;
    const theirs = { id, organizationId };

    await expect(conversation(member, theirs)).resolves.toMatchObject({
      status: httpStatus.NOT_FOUND,
    });
    await expect(check(member, theirs)).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    await expect(send(member, theirs)).resolves.toMatchObject({ status: httpStatus.NOT_FOUND });
    expect(sendCalls()).toEqual([]);
  });
});

describe("the daily limit of a mailbox (integration)", () => {
  it("lets 20 emails out in 24 hours, whether they are pressed one by one or at once", async () => {
    await mailbox();
    const leads = [];

    for (let index = 0; index < 23; index += 1) {
      leads.push(await seedEmailLead(organization));
    }

    const [refused, ...others] = leads;

    if (refused === undefined) {
      throw new Error("No lead");
    }

    unipile.failNextWith({
      status: httpStatus.UNPROCESSABLE_CONTENT,
      type: "provider/unprocessable_entity",
    });
    await send(member, refused);
    const answers = await Promise.all(others.map(async (lead) => send(member, lead)));
    const over = answers.filter(({ message }) => message?.state === "failed");

    expect(unipile.mailboxes.sent).toHaveLength(20);
    expect(over).toHaveLength(2);
    expect(over[0]?.message).toMatchObject({ failure: "limit_reached" });

    await connectAgain();
    const pressAgain = async () => {
      const { pressId } = await storedMessage(refused.id);
      return send(member, refused, seenEmail(pressId));
    };
    await expect(pressAgain()).resolves.toMatchObject({ message: { failure: "limit_reached" } });

    vi.setSystemTime(Date.now() + time.ONE_DAY + time.ONE_MINUTE);
    await expect(pressAgain()).resolves.toMatchObject({ message: { state: "sent" } });
  }, 60_000);

  it("counts for the connection while the provider doesn't say whose mailbox it is", async () => {
    await mailbox();
    await prisma.sendingAccount.updateMany({
      data: { providerUserId: null },
      where: { userId: member.id },
    });
    const { id } = await prisma.sendingAccount.findFirstOrThrow({ where: { userId: member.id } });

    await expect(send(member, await seedEmailLead(organization))).resolves.toMatchObject({
      message: { state: "sent" },
    });
    await expect(readClaim(`sending:email:${id}:1`)).resolves.not.toBeNull();
  });

  it("stops a press while it can't be counted", async () => {
    await mailbox();
    const account = await prisma.sendingAccount.findFirstOrThrow({
      where: { connectedAt: { not: null }, userId: member.id },
    });
    failNextObjectCall({ action: "claim", name: `sending:email:${account.providerUserId}:1` });
    const lead = await seedEmailLead(organization);

    await expect(send(member, lead)).resolves.toMatchObject({
      message: { failure: "unavailable", state: "failed" },
    });
    expect(sendCalls()).toEqual([]);
  });
});

describe("a press that breaks half way (integration)", () => {
  it("gives the message back when its look-ups can't be queued, sending nothing", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    failNextSend(new Error("The queue is down"));

    const { message } = await send(member, lead);
    expect(message).toMatchObject({ failure: "unavailable", state: "failed" });
    expect(sendCalls()).toEqual([]);

    await expect(send(member, lead, seenEmail(message?.pressId ?? null))).resolves.toMatchObject({
      message: { state: "sent" },
    });
  });

  it("finds the email it sent when it stopped before saving that, and never sends it again", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    vi.spyOn(repositories.leadMessage, "markSent").mockRejectedValueOnce(new Error("Stopped"));

    await expect(send(member, lead)).resolves.toMatchObject({
      status: httpStatus.INTERNAL_SERVER_ERROR,
    });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

    const { pressId } = await storedMessage(lead.id);
    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "sending" } });
    vi.setSystemTime(Date.now() + time.TWO_MINUTES);
    await expect(send(member, lead, seenEmail(pressId))).resolves.toMatchObject({
      message: { state: "unconfirmed" },
    });

    await lookAfter(lead.id, 1);
    await expect(conversation(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    expect(sendCalls()).toHaveLength(1);
  });

  it("marks the lead later when it stopped before doing so, once", async () => {
    await mailbox();
    const lead = await seedEmailLead(organization);
    vi.spyOn(repositories.lead, "updateIfOutcomeUnchanged").mockRejectedValueOnce(
      new Error("Stopped"),
    );

    await expect(send(member, lead)).resolves.toMatchObject({ message: { state: "sent" } });
    await expect(leadState(lead.id)).resolves.toEqual(UNTOUCHED);

    await lookAfter(lead.id, 1);
    await lookAfter(lead.id, 5);
    await expect(leadState(lead.id)).resolves.toEqual(SENT);
    await expect(timesContacted(lead.id)).resolves.toBe(1);
    expect((await storedLead(lead.id)).sentChannel).toBe("email");
    expect(sendCalls()).toHaveLength(1);
  });
});
