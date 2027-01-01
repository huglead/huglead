import { errors, httpStatus, limits, time } from "@huglead/shared/constants";
import { ErrorResponseSchema } from "@huglead/shared/dtos";
import type { AnswerLeadBody } from "@huglead/shared/validators";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobDelays, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import type { ArrivedEmail, FakeEmail } from "../helpers/fake-mailboxes.js";
import type { UnipileFailure } from "../helpers/fake-unipile-part.js";
import type { FakeUnipile } from "../helpers/fake-unipile.js";
import { routeFetch } from "../helpers/fetch-routes.js";
import {
  ADDRESS,
  answerSeen,
  leadMessageClient,
  leadState,
  seedEmailLead,
  SUBJECT,
} from "../helpers/lead-email.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sendingClient, setUpSending } from "../helpers/sending.js";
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
const { prisma } = await import("@huglead/db");
const { env } = await import("../../src/env.js");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const { answer, check, markAnswerSent, send, thread } = leadMessageClient(web);

const TEXT = "Does Thursday work?";
const REFUSED: UnipileFailure = {
  status: httpStatus.UNPROCESSABLE_CONTENT,
  type: "provider/unprocessable_entity",
};

const BUSY: UnipileFailure = {
  status: httpStatus.SERVICE_UNAVAILABLE,
  type: "provider/service_unavailable",
};

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;

type Lead = Awaited<ReturnType<typeof seedEmailLead>>;

function firstSent(): FakeEmail {
  const [email] = unipile.mailboxes.sent;

  if (email === undefined) {
    throw new Error("Nothing was sent");
  }

  return email;
}

async function sentAnswers(): Promise<unknown[]> {
  const calls = unipile.requests.filter(({ url }) => url.endsWith("/emails/send")).slice(1);
  return Promise.all(calls.map(async (call) => call.clone().json()));
}

async function hear(change: Partial<ArrivedEmail> = {}): Promise<void> {
  vi.setSystemTime(Date.now() + time.ONE_MINUTE);
  await accounts.receive({
    event: unipile.answer(firstSent(), { body_plain: "Tell me more", ...change }),
  });
}

async function answeredLead(change: Partial<ArrivedEmail> = {}): Promise<Lead> {
  const lead = await seedEmailLead(organization);
  await send(member, lead);
  await hear(change);

  return lead;
}

async function seenIn(lead: Lead, text = TEXT, user = member): Promise<AnswerLeadBody> {
  return answerSeen((await thread(user, lead)).messages, text);
}

async function reply(lead: Lead, text = TEXT, user = member) {
  return answer(user, lead, await seenIn(lead, text, user));
}

async function loseUntilNotFound(lead: Lead, text = TEXT): Promise<() => void> {
  loseNextAnswer();
  await reply(lead, text);
  const kept = unipile.mailboxes.sent.splice(-1);
  await lookAgain(15);

  return () => void unipile.mailboxes.sent.push(...kept);
}

function loseNextAnswer(): void {
  unipile.mailboxes.loseNextAnswer(async () => Promise.reject(new TypeError("fetch failed")));
}

async function lookAgain(minutes: 1 | 5 | 15): Promise<void> {
  vi.setSystemTime(Date.now() + minutes * time.ONE_MINUTE);
  await deliverJobs(
    sentJobs.filter((job) => job.type === "message.look" && jobDelays.get(job) === minutes * 60),
  );
}

async function markLastSent(lead: Lead): Promise<void> {
  unipile.failNextWith(BUSY);
  await lookAgain(15);
  const { messages } = await thread(member, lead);
  await markAnswerSent(member, lead, { pressId: messages.at(-1)?.pressId ?? "" });
}

async function disconnect(): Promise<void> {
  const listed = await accounts.accounts(member, organization);
  const mailbox = listed.find(({ kind }) => kind === "email");
  await accounts.disconnect(member, organization, mailbox?.id ?? "");
  await settleBackgroundWork();
}

async function startAnew(): Promise<void> {
  sentJobs.length = 0;
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
  await accounts.connect(unipile, member, organization, "email");
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  serveDurableObjects();
  mockReportError.mockClear();
  await startAnew();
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

describe("answering a lead (integration)", () => {
  it("sends one email in their thread, and shows it below what they wrote", async () => {
    const lead = await answeredLead({ id: "email_theirs" });
    const before = await leadState(lead.id);

    const { answering, messages, status } = await reply(lead);

    expect(status).toBe(httpStatus.OK);
    await expect(sentAnswers()).resolves.toEqual([
      {
        plain_text: TEXT,
        reply_to_provider_id: "email_theirs",
        subject: `Re: ${SUBJECT}`,
        to: [{ email: ADDRESS }],
      },
    ]);
    expect(messages).toMatchObject([
      { kind: "first", state: "sent" },
      { state: "received", text: "Tell me more" },
      { direction: "outgoing", kind: "answer", state: "sent", text: TEXT },
    ]);
    expect(answering).toMatchObject([{ by: "caller" }]);
    expect(unipile.mailboxes.sent[1]?.thread_id).toBe(firstSent().thread_id);
    await expect(leadState(lead.id)).resolves.toEqual(before);
    await expect(prisma.leadEvent.count({ where: { leadId: lead.id } })).resolves.toBe(3);
  });

  it("goes to who the last message seen asked for, not to one that came since", async () => {
    const lead = await answeredLead({ id: "email_1", reply_to: [{ email: "office@example.com" }] });
    const seen = await seenIn(lead);
    await hear({
      cc: [{ email: ADDRESS }],
      from: [{ email: "olive@orbit.example" }],
      id: "email_2",
    });

    await answer(member, lead, seen);
    await reply(lead, "And you, Olive?");

    await expect(sentAnswers()).resolves.toMatchObject([
      { reply_to_provider_id: "email_1", to: [{ email: "office@example.com" }] },
      { reply_to_provider_id: "email_2", to: [{ email: "olive@orbit.example" }] },
    ]);
  });

  it("answers the person when a machine wrote last", async () => {
    const lead = await answeredLead({ id: "email_person" });
    await hear({
      cc: [{ email: ADDRESS }],
      from: [{ email: "robot@orbit.example" }],
      headers: [{ name: "Auto-Submitted", value: "auto-generated" }],
    });

    await expect(reply(lead)).resolves.toMatchObject({ status: httpStatus.OK });

    await expect(sentAnswers()).resolves.toMatchObject([
      { reply_to_provider_id: "email_person", to: [{ email: ADDRESS }] },
    ]);
  });

  it("reaches them when their mail has no id at Unipile, or moved to another folder", async () => {
    const lead = await answeredLead({ id: "", message_id: "<theirs@mail.example>" });
    await reply(lead, "One");
    await hear({ folders: ["folder_plain"], id: "email_moved", message_id: "theirs@mail.example" });
    await reply(lead, "Two");

    const [one, two] = await sentAnswers();
    expect(one).not.toHaveProperty("reply_to_provider_id");
    expect(two).toMatchObject({ reply_to_provider_id: "email_moved" });
  });

  it.each([{ subject: "RE: Hello" }, { subject: null }])(
    "adds no second Re:, and none to nothing: $subject",
    async ({ subject }) => {
      const lead = await answeredLead();
      await prisma.leadMessage.updateMany({
        data: { subject },
        where: { kind: "first", leadId: lead.id },
      });

      await reply(lead);

      await expect(sentAnswers()).resolves.toMatchObject([{ subject: subject ?? "" }]);
    },
  );

  it("doesn't count towards the daily limit of first emails", async () => {
    const lead = await answeredLead();

    for (let index = 0; index <= limits.MAX_FIRST_EMAILS_PER_DAY; index += 1) {
      const { messages } = await reply(lead, `Answer ${String(index)}`);
      expect(messages.at(-1)).toMatchObject({ state: "sent" });
    }
  });

  it("is recognized when they answer the answer", async () => {
    const lead = await answeredLead();
    await reply(lead);
    const ours = unipile.mailboxes.sent[1];
    await accounts.receive({
      event: unipile.answer(ours ?? firstSent(), { body_plain: "Yes!", thread_id: "thread_new" }),
    });

    const { messages } = await thread(member, lead);
    expect(messages.map(({ text }) => text).slice(1)).toEqual(["Tell me more", TEXT, "Yes!"]);
  });
});

describe("the same answer more than once (integration)", () => {
  it("is one email, for many presses and from any tab", async () => {
    const lead = await answeredLead();
    const body = await seenIn(lead);

    const answers = await Promise.all(
      Array.from({ length: 5 }, async () => answer(member, lead, body)),
    );
    await answer(member, lead, { ...body, text: `  ${TEXT}\n` });

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => httpStatus.OK));
    await expect(sentAnswers()).resolves.toHaveLength(1);
  });

  it("can be said again once something new was said", async () => {
    const lead = await answeredLead();
    await reply(lead);
    await hear();
    await reply(lead);

    await expect(sentAnswers()).resolves.toHaveLength(2);
  });

  it.each([
    {
      name: "another tab found it",
      settle: async (lead: Lead) => reply(lead),
    },
    {
      name: "they answered it",
      settle: async () => hear({ headers: [], thread_id: "thread_other" }),
    },
  ])("isn't sent again from a tab that doesn't show that $name", async ({ settle }) => {
    const lead = await answeredLead();
    const showUp = await loseUntilNotFound(lead);
    const outdated = await seenIn(lead);
    showUp();
    await settle(lead);

    const { messages } = await answer(member, lead, outdated);

    expect(messages.filter(({ text }) => text === TEXT)).toMatchObject([{ state: "sent" }]);
    await expect(sentAnswers()).resolves.toHaveLength(1);
    await reply(lead);
    await expect(sentAnswers()).resolves.toHaveLength(2);
  });

  it("isn't sent from a tab that misses what became of the last one", async () => {
    const lead = await answeredLead();
    unipile.mailboxes.refuseNextSend(REFUSED);
    await reply(lead);
    const outdated = await seenIn(lead);
    await reply(lead, "Or Friday?");
    await loseUntilNotFound(lead);

    const { messages } = await answer(member, lead, outdated);

    expect(messages.at(-1)).toMatchObject({ state: "not_found", text: TEXT });
    await expect(sentAnswers()).resolves.toHaveLength(3);
    await reply(lead);
    await expect(sentAnswers()).resolves.toHaveLength(4);
  });

  it("is one email for two tabs that saw different last messages", async () => {
    const lead = await answeredLead();
    const seenBefore = await seenIn(lead);
    await hear();
    const seenSince = await seenIn(lead);

    await answer(member, lead, seenBefore);
    await answer(member, lead, seenSince);

    await expect(sentAnswers()).resolves.toHaveLength(1);
  });

  it("isn't sent beside another one that is still under way", async () => {
    const lead = await answeredLead();
    const body = await seenIn(lead);
    loseNextAnswer();
    await answer(member, lead, body);

    const { messages } = await answer(member, lead, { ...body, text: "Something else" });

    expect(messages.at(-1)).toMatchObject({ state: "unconfirmed", text: TEXT });
    await expect(sentAnswers()).resolves.toHaveLength(1);
  });

  it("is sent at most once per press, whatever happens in between", async () => {
    const STEPS = ["hear", "look", "check", "press", "press, lost", "press, refused", "repeat"];

    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom(...STEPS), { maxLength: 10 }), async (steps) => {
        await startAnew();
        const lead = await answeredLead();
        const callsOf = new Map<string, number>();
        let body = await seenIn(lead);

        for (const step of steps) {
          const before = (await sentAnswers()).length;

          if (step === "hear") {
            await hear();
          } else if (step === "look") {
            await lookAgain(15);
          } else if (step === "check") {
            await check(member, lead);
          } else {
            if (step !== "repeat") {
              body = await seenIn(lead);
            }

            if (step === "press, lost") {
              loseNextAnswer();
            } else if (step === "press, refused") {
              unipile.mailboxes.refuseNextSend(REFUSED);
            }

            await Promise.all([answer(member, lead, body), answer(member, lead, body)]);
          }

          const calls = (await sentAnswers()).length - before;
          const isPress = step === "repeat" || step.startsWith("press");
          const total = (callsOf.get(body.lastMessageId) ?? 0) + calls;
          callsOf.set(body.lastMessageId, isPress ? total : 0);
          expect(isPress ? total : calls).toBeLessThanOrEqual(isPress ? 1 : 0);
        }
      }),
      { numRuns: 12 },
    );
  }, 180_000);
});

describe("an answer nobody knows the result of (integration)", () => {
  it("is looked for, and turns to sent without a second email", async () => {
    const lead = await answeredLead();
    loseNextAnswer();

    const { messages } = await reply(lead);
    expect(messages.at(-1)).toMatchObject({ canCheck: true, failure: null, state: "unconfirmed" });
    await reply(lead);
    await lookAgain(1);

    const { messages: found } = await thread(member, lead);
    expect(found.at(-1)).toMatchObject({ state: "sent", text: TEXT });
    await expect(sentAnswers()).resolves.toHaveLength(1);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });

  it("isn't taken for the answer before it", async () => {
    const lead = await answeredLead();
    await reply(lead, "One");
    loseNextAnswer();
    await reply(lead, "Two");
    unipile.mailboxes.sent.pop();
    await lookAgain(15);

    const { messages } = await thread(member, lead);
    expect(messages.slice(-2)).toMatchObject([
      { state: "sent", text: "One" },
      { state: "not_found", text: "Two" },
    ]);
  });

  function deliverLate(showUp: () => void): void {
    showUp();
    Object.assign(unipile.mailboxes.sent.at(-1) ?? {}, { date: new Date().toISOString() });
  }

  async function checkAgain(lead: Lead): Promise<void> {
    unipile.failNextWith(BUSY);
    await lookAgain(15);
    const { messages } = await thread(member, lead);
    expect(messages.at(-1)).toMatchObject({ canCheck: true, state: "unchecked" });
    await check(member, lead);
  }

  it.each([
    { how: "by the last look", look: async () => lookAgain(15) },
    { how: "by Check again", look: checkAgain },
  ])("is told from an earlier lost one that is delivered late $how", async ({ look }) => {
    const lead = await answeredLead();
    const showUp = await loseUntilNotFound(lead, "One");
    loseNextAnswer();
    await reply(lead, "Two");
    unipile.mailboxes.sent.pop();
    deliverLate(showUp);

    await look(lead);

    const { messages } = await thread(member, lead);
    expect(messages.slice(2)).toMatchObject([
      { state: "sent", text: "One" },
      { state: "not_found", text: "Two" },
    ]);
    const { messages: again } = await reply(lead, "Two");
    expect(again.slice(2)).toMatchObject([
      { state: "sent", text: "One" },
      { state: "sent", text: "Two" },
    ]);
    await expect(sentAnswers()).resolves.toHaveLength(3);
  });

  it("is found before the last one when it is written again", async () => {
    const lead = await answeredLead();
    const showUp = await loseUntilNotFound(lead, "One");
    await loseUntilNotFound(lead, "Two");
    deliverLate(showUp);

    const { messages } = await reply(lead, "One");

    expect(messages.slice(2)).toMatchObject([
      { state: "sent", text: "One" },
      { state: "not_found", text: "Two" },
    ]);
    await expect(sentAnswers()).resolves.toHaveLength(2);
  });

  it.each([
    {
      name: "came back",
      settle: async () =>
        accounts.receive({ event: unipile.bounce(unipile.mailboxes.sent[1] ?? firstSent()) }),
      state: "bounced",
    },
    { name: "was marked as sent", settle: markLastSent, state: "sent" },
  ])("isn't confused with another lost one that $name", async ({ settle, state }) => {
    const lead = await answeredLead();
    await loseUntilNotFound(lead, "One");
    loseNextAnswer();
    await reply(lead, "Two");
    await settle(lead);

    const { messages } = await reply(lead, "One");

    expect(messages.slice(2)).toMatchObject([
      { state, text: "Two" },
      { state: "sent", text: "One" },
    ]);
    await expect(sentAnswers()).resolves.toHaveLength(3);
  });

  it("is never offered again when its copy could be that of the same words before", async () => {
    const lead = await answeredLead();
    await loseUntilNotFound(lead);
    loseNextAnswer();
    await reply(lead);
    unipile.failNextWith(BUSY);
    await lookAgain(15);

    await check(member, lead);

    const { messages } = await thread(member, lead);
    expect(messages.slice(2)).toMatchObject([{ state: "sent", text: TEXT }]);
    await expect(sentAnswers()).resolves.toHaveLength(2);
  });

  it.each([
    {
      name: "came back",
      settle: async () =>
        accounts.receive({ event: unipile.bounce(unipile.mailboxes.sent[1] ?? firstSent()) }),
      state: "bounced",
    },
    { name: "was marked as sent", settle: markLastSent, state: "sent" },
  ])("keeps its own copy when the same words before it $name", async ({ settle, state }) => {
    const lead = await answeredLead();
    loseNextAnswer();
    await reply(lead);
    await settle(lead);
    unipile.mailboxes.sent.pop();
    const showUp = await loseUntilNotFound(lead);
    loseNextAnswer();
    await reply(lead, "Or Friday?");
    unipile.mailboxes.sent.pop();
    unipile.failNextWith(BUSY);
    await lookAgain(15);
    deliverLate(showUp);
    const seen = await seenIn(lead);

    await check(member, lead);
    await answer(member, lead, seen);

    const { messages } = await thread(member, lead);
    expect(messages.slice(2)).toMatchObject([
      { state, text: TEXT },
      { state: "sent", text: TEXT },
      { state: "not_found", text: "Or Friday?" },
    ]);
    await expect(sentAnswers()).resolves.toHaveLength(3);
  });

  it("is settled even when nobody can tell what became of an earlier lost one", async () => {
    const lead = await answeredLead();
    await loseUntilNotFound(lead, "One");
    loseNextAnswer();
    await reply(lead, "Two");
    unipile.mailboxes.sent.pop();
    const beforeTwo = new Date(Date.now() - time.FIVE_MINUTES);
    unipile.mailboxes.keepSent(firstSent().accountId, ADDRESS, beforeTwo);
    mockReportError.mockClear();

    await lookAgain(15);

    const { messages } = await thread(member, lead);
    expect(messages.slice(2)).toMatchObject([{ state: "not_found", text: "Two" }]);
    const { id: leadMessageId, state } = await prisma.leadMessage.findFirstOrThrow({
      where: { leadId: lead.id, text: "One" },
    });
    expect(state).toBe("not_found");
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { leadMessageId, phase: "lead_message_look" },
    });
  });

  it("is never offered again because a lost one before it had its words without a quote", async () => {
    const quoting = "Thursday works.\n\n> Can we do Thursday?";
    const lead = await answeredLead();
    await loseUntilNotFound(lead, "Thursday works.");
    loseNextAnswer();
    await reply(lead, quoting);

    await checkAgain(lead);

    const { messages } = await thread(member, lead);
    expect(messages.slice(2)).toMatchObject([{ state: "sent", text: quoting }]);
  });

  it("is told from a lost one before it by nothing but its link", async () => {
    const lead = await answeredLead();
    const showUp = await loseUntilNotFound(lead, "Book here: https://cal.example/a");
    loseNextAnswer();
    await reply(lead, "Book here: https://cal.example/b");
    unipile.mailboxes.sent.pop();
    deliverLate(showUp);

    await checkAgain(lead);

    const { messages } = await thread(member, lead);
    expect(messages.slice(2)).toMatchObject([
      { state: "sent", text: "Book here: https://cal.example/a" },
      { state: "not_found", text: "Book here: https://cal.example/b" },
    ]);
  });

  it("is looked for once more before it is sent again", async () => {
    const lead = await answeredLead();
    loseNextAnswer();
    await reply(lead);
    const kept = unipile.mailboxes.sent.splice(1);
    await lookAgain(15);
    unipile.mailboxes.sent.push(...kept);

    const { messages } = await reply(lead);

    expect(messages.at(-1)).toMatchObject({ state: "sent" });
    await expect(sentAnswers()).resolves.toHaveLength(1);
  });

  it.each([
    { refusedState: "not_found", states: [], text: TEXT },
    { refusedState: "failed", states: ["failed"], text: "Or Friday?" },
  ])("is still looked for after $text was refused", async ({ refusedState, states, text }) => {
    const lead = await answeredLead();
    loseNextAnswer();
    await reply(lead);
    const kept = unipile.mailboxes.sent.splice(1);
    await lookAgain(15);
    unipile.mailboxes.refuseNextSend(REFUSED);
    const { messages: refused } = await reply(lead, text);
    expect(refused.at(-1)).toMatchObject({ failure: "refused", state: refusedState });
    unipile.mailboxes.sent.push(...kept);

    const { messages } = await reply(lead, text);

    expect(messages.map(({ state }) => state)).toEqual(["sent", "received", "sent", ...states]);
    expect(messages[2]).toMatchObject({ text: TEXT });
    expect(unipile.mailboxes.sentTo(ADDRESS)).toHaveLength(2);
  });

  it("is still looked for after other words were sent", async () => {
    const lead = await answeredLead();
    const showUp = await loseUntilNotFound(lead);
    await reply(lead, "Or Friday?");
    showUp();

    const { messages } = await reply(lead);

    expect(messages.slice(2).map(({ state, text }) => ({ state, text }))).toEqual([
      { state: "sent", text: TEXT },
      { state: "sent", text: "Or Friday?" },
    ]);
    expect(unipile.mailboxes.sentTo(ADDRESS)).toHaveLength(3);
  });

  it("can be checked again when that look fails, and holds the next one up until then", async () => {
    const lead = await answeredLead();
    const showUp = await loseUntilNotFound(lead);
    await reply(lead, "Or Friday?");
    unipile.failNextWith(BUSY);

    const { messages } = await reply(lead);
    expect(messages.filter(({ state }) => state === "unchecked")).toMatchObject([
      { canCheck: true, text: TEXT },
    ]);
    showUp();
    await check(member, lead);

    const { messages: found } = await thread(member, lead);
    expect(found.map(({ state }) => state)).toEqual(["sent", "received", "sent", "sent"]);
    await expect(sentAnswers()).resolves.toHaveLength(2);
  });

  it("can be checked again while the look-up fails, then sent again", async () => {
    const lead = await answeredLead();
    loseNextAnswer();
    await reply(lead);
    unipile.failNextWith({
      status: httpStatus.SERVICE_UNAVAILABLE,
      type: "provider/service_unavailable",
    });
    await lookAgain(15);
    const { messages: unchecked } = await reply(lead);
    expect(unchecked.at(-1)).toMatchObject({ state: "unchecked" });

    unipile.mailboxes.sent.pop();
    await check(member, lead);
    const { messages: notFound } = await thread(member, lead);
    expect(notFound.at(-1)).toMatchObject({ state: "not_found", text: TEXT });

    const { messages } = await reply(lead);
    expect(messages.map(({ state }) => state)).toEqual(["sent", "received", "sent"]);
    await expect(sentAnswers()).resolves.toHaveLength(2);
  });
});

describe("an answer from a mailbox that may keep no copies (integration)", () => {
  async function lostAnswer(): Promise<{ lead: Lead; pressId: string }> {
    await prisma.sendingAccount.updateMany({
      data: { provider: "imap" },
      where: { userId: member.id },
    });
    unipile.mailboxes.answerSendsWith(({ message_id }) => ({ id: "", message_id }));
    const lead = await answeredLead();
    loseNextAnswer();
    const { messages } = await reply(lead);
    unipile.mailboxes.sent.pop();

    return { lead, pressId: messages.at(-1)?.pressId ?? "" };
  }

  it("is marked as sent by its writer, who can then write the next one", async () => {
    const { lead, pressId } = await lostAnswer();
    await markAnswerSent(member, lead, { pressId });
    await expect(thread(member, lead)).resolves.toMatchObject({
      messages: [{}, {}, { state: "unconfirmed" }],
    });
    await lookAgain(15);
    const { messages: before } = await thread(member, lead);
    expect(before.at(-1)).toMatchObject({ canCheck: true, state: "unchecked" });

    await markAnswerSent(organization.owner, lead, { pressId });
    const { messages: untouched } = await thread(member, lead);
    expect(untouched.at(-1)).toMatchObject({ state: "unchecked" });

    const { messages } = await markAnswerSent(member, lead, { pressId });
    expect(messages.at(-1)).toMatchObject({ pressId, state: "sent", text: TEXT });
    await reply(lead, "And one more thing");
    await expect(sentAnswers()).resolves.toHaveLength(2);
  });

  it("marks nothing that isn't lost", async () => {
    const { lead } = await lostAnswer();
    const { messages } = await thread(member, lead);
    const states = messages.map(({ state }) => state);

    for (const { pressId } of messages.slice(0, 2)) {
      const { messages: after } = await markAnswerSent(member, lead, { pressId });
      expect(after.map(({ state }) => state)).toEqual(states);
    }
  });
});

describe("an answer that wasn't sent (integration)", () => {
  it("keeps its text and says why to its writer alone, and can be pressed again", async () => {
    const lead = await answeredLead();
    unipile.mailboxes.refuseNextSend(REFUSED);

    const { messages } = await reply(lead);
    expect(messages.at(-1)).toMatchObject({ failure: "refused", state: "failed", text: TEXT });
    const { messages: seenByOwner } = await thread(organization.owner, lead);
    expect(seenByOwner).toHaveLength(2);

    const { messages: again } = await reply(lead);
    expect(again.map(({ state }) => state)).toEqual(["sent", "received", "sent"]);
  });

  it("asks to log in again when the mailbox was signed out", async () => {
    const lead = await answeredLead();
    unipile.mailboxes.refuseNextSend({
      status: httpStatus.UNAUTHORIZED,
      type: "provider/invalid_authorization",
    });

    const { messages } = await reply(lead);

    expect(messages.at(-1)).toMatchObject({ failure: null, state: "failed", text: TEXT });
    const listed = await accounts.accounts(member, organization);
    expect(listed.find(({ kind }) => kind === "email")?.state).toBe("signed_out");
    await reply(lead);
    await expect(sentAnswers()).resolves.toHaveLength(1);
  });

  it("doesn't come back because the bounce of another email is told twice", async () => {
    const lead = await answeredLead();
    const bounce = unipile.bounce(firstSent());
    await accounts.receive({ event: bounce });
    unipile.mailboxes.answerSendsWith(() => ({}));
    await reply(lead);

    await accounts.receive({ event: bounce });

    const { messages } = await thread(member, lead);
    expect(messages.map(({ state }) => state)).toEqual(["bounced", "received", "sent"]);
  });

  it("says that it came back when it bounced", async () => {
    const lead = await answeredLead();
    await reply(lead);
    const ours = unipile.mailboxes.sent[1];
    await accounts.receive({ event: unipile.bounce(ours ?? firstSent(), "mailbox_over_quota") });

    const { messages } = await thread(member, lead);
    expect(messages.map(({ failure, state }) => ({ failure, state }))).toEqual([
      { failure: null, state: "sent" },
      { failure: null, state: "received" },
      { failure: "came_back", state: "bounced" },
    ]);
    await expect(leadState(lead.id)).resolves.toMatchObject({ status: "replied" });
  });
});

describe("who can answer (integration)", () => {
  it("is only the member whose account started the conversation", async () => {
    const lead = await answeredLead();
    await accounts.connect(unipile, organization.owner, organization, "email");

    const { answering, messages } = await thread(organization.owner, lead);
    expect(messages.map(({ text }) => text).at(-1)).toBe("Tell me more");
    expect(answering).toEqual([{ by: "teammate", channel: "email", name: "Roster User" }]);

    const path = `/organizations/${lead.organizationId}/leads/${lead.id}/conversation/answers`;
    const body = await seenIn(lead);
    const response = await web(organization.owner, "POST", path, body);
    expect(response.status).toBe(httpStatus.FORBIDDEN);
    expect(ErrorResponseSchema.parse(await response.json()).message).toBe(errors.FORBIDDEN);
    await expect(sentAnswers()).resolves.toEqual([]);
  });

  it("is nobody once the account is gone, also after connecting another one", async () => {
    const lead = await answeredLead();
    const seen = await seenIn(lead);
    await disconnect();
    vi.setSystemTime(Date.now() + time.ONE_SECOND);

    for (const isConnectedAgain of [false, true]) {
      if (isConnectedAgain) {
        await accounts.connect(unipile, member, organization, "email");
      }

      const { answering, messages } = await answer(member, lead, seen);
      expect(messages).toHaveLength(2);
      expect(answering).toEqual([{ by: "nobody", channel: "email" }]);
    }

    await expect(thread(organization.owner, lead)).resolves.toMatchObject({
      answering: [{ by: "teammate", name: "Roster User" }],
    });
    await prisma.sendingAccount.updateMany({
      data: { userId: null },
      where: { userId: member.id },
    });
    await expect(thread(organization.owner, lead)).resolves.toMatchObject({
      answering: [{ by: "nobody" }],
    });
    await expect(sentAnswers()).resolves.toEqual([]);
  });

  it("is nobody before a person answered", async () => {
    const lead = await seedEmailLead(organization);
    await send(member, lead);

    await expect(reply(lead)).resolves.toMatchObject({ answering: [], status: httpStatus.OK });
    await expect(answer(member, lead, answerSeen([], TEXT))).resolves.toMatchObject({
      status: httpStatus.OK,
    });
    await expect(sentAnswers()).resolves.toEqual([]);
  });

  it.each([
    { name: "no text", change: { text: " \n" } },
    { name: "too much text", change: { text: "a".repeat(5001) } },
    { name: "no message seen", change: { lastMessageId: "" } },
  ])("refuses $name", async ({ change }) => {
    const lead = await seedEmailLead(organization);
    const body = { ...answerSeen([], TEXT), ...change };

    await expect(answer(member, lead, body)).resolves.toMatchObject({
      status: httpStatus.BAD_REQUEST,
    });
  });

  it("goes out without a question about sequences where nobody has one", async () => {
    const lead = await answeredLead();
    const body = await seenIn(lead);
    const asked: unknown[] = [];
    env.POSTHOG_KEY = "phc_test";
    routeFetch("https://eu.i.posthog.com/flags?v=2", async (request) => {
      asked.push(await request.json());
      return Response.json({ flags: {} });
    });

    const answered = await answer(member, lead, body);
    await settleBackgroundWork();
    env.POSTHOG_KEY = undefined;
    expect(answered).toMatchObject({ status: httpStatus.OK });
    await expect(sentAnswers()).resolves.toHaveLength(1);
    expect(asked).toEqual([]);
  });

  it("knows no lead of another organization, and no conversation without the feature", async () => {
    const lead = await answeredLead();
    const body = await seenIn(lead);
    const other = await seedPaidOrganization();
    const theirs = { id: lead.id, organizationId: other.organizationId };

    await expect(answer(other.owner, theirs, body)).resolves.toMatchObject({
      status: httpStatus.NOT_FOUND,
    });
    env.FEATURE_FLAGS_ON = [];
    env.POSTHOG_KEY = undefined;
    await expect(answer(member, lead, body)).resolves.toMatchObject({
      status: httpStatus.NOT_FOUND,
    });
    await expect(sentAnswers()).resolves.toEqual([]);
  });
});
