import { errors, httpStatus, time } from "@huglead/shared/constants";
import {
  type AcceptedLeadDto,
  ErrorResponseSchema,
  SendingResponseSchema,
} from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { captureConsoleLines } from "../helpers/console-lines.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import type { FakePerson } from "../helpers/fake-linkedin.js";
import type { UnipileFailure } from "../helpers/fake-unipile-part.js";
import type { FakeUnipile } from "../helpers/fake-unipile.js";
import { leadMessageClient, leadState, lookAfterPress } from "../helpers/lead-email.js";
import {
  callsTo,
  type LinkedinLead,
  profileReads,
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
const { prisma, repositories } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);
const accounts = sendingClient(app, web);
const client = leadMessageClient(web);

const UNTOUCHED = { sentChannel: null, sentText: null, status: "ready" };
const REQUESTS = /\/users\/me\/relation-requests$/u;
const BUSY: UnipileFailure = {
  status: httpStatus.SERVICE_UNAVAILABLE,
  type: "provider/service_unavailable",
};
const SIGNED_OUT: UnipileFailure = {
  status: httpStatus.UNAUTHORIZED,
  type: "provider/invalid_authorization",
};

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;
let accountId: string;

async function seed(change: Parameters<typeof seedLinkedinLead>[2] = {}): Promise<LinkedinLead> {
  return seedLinkedinLead(unipile, organization, change);
}

async function look({ lead }: LinkedinLead, user = member) {
  return (await client.linkedin(user, lead)).connection;
}

async function press(to: LinkedinLead, after: string | null = null, user = member) {
  const { connection, messages, status } = await client.connect(
    user,
    to.lead,
    seenProfile(to, after),
  );

  return { connection, request: messages.find(({ kind }) => kind === "request"), status };
}

async function requestOf({ lead }: LinkedinLead, user = member) {
  const { messages } = await client.thread(user, lead);
  return messages.find(({ kind }) => kind === "request");
}

async function storedRequest({ lead }: LinkedinLead) {
  return prisma.leadMessage.findFirstOrThrow({ where: { kind: "request", leadId: lead.id } });
}

async function write(to: LinkedinLead): Promise<void> {
  unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE" });
  await client.message(member, to.lead, seenMessage(to));
}

function requestCalls(): Request[] {
  return callsTo(unipile, REQUESTS);
}

function lose(): void {
  unipile.linkedin.loseNextAnswer(async () => Response.json({}, { status: BUSY.status }));
}

function forgetRequest({ person }: LinkedinLead): void {
  unipile.linkedin.relate(accountId, person, { request: null });
}

async function acceptedLeads(user = member): Promise<AcceptedLeadDto[]> {
  const response = await web(user, "GET", `/organizations/${organization.organizationId}/sending`);
  const { data } = SendingResponseSchema.parse(await response.json());

  return data.status === "on" ? data.accepted : [];
}

async function accept({ person }: LinkedinLead): Promise<void> {
  await accounts.receive({ event: unipile.connect(accountId, person) });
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
  ({ accountId } = await accounts.connect(unipile, member, organization, "linkedin"));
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

describe("how the member's LinkedIn knows a lead (integration)", () => {
  it.each<[string, Partial<FakePerson>, string]>([
    ["a connection", { distance: "FIRST_DEGREE" }, "connected"],
    ["a second degree", { distance: "SECOND_DEGREE" }, "stranger"],
    ["a third degree", { distance: "THIRD_DEGREE" }, "stranger"],
    ["someone the member asked by hand", { request: "sent" }, "requested"],
    ["someone who asked the member", { request: "received" }, "asked"],
    ["someone out of the network", { distance: "OUT_OF_NETWORK" }, "unreachable"],
    ["someone LinkedIn says nothing about", { distance: null }, "unreachable"],
  ])("is read for %s", async (_who, change, relation) => {
    const to = await seed(change);

    await expect(look(to)).resolves.toEqual({
      address: to.address,
      isAccepted: false,
      relation,
    });
    const [read, ...others] = profileReads(unipile);
    expect(others).toEqual([]);
    expect(read?.headers.get("cache-control")).toBe("no-cache");
    expect(requestCalls()).toEqual([]);
  });

  it("is read at the last part of the address, encoded once", async () => {
    const to = await seed({ slug: "odalys-müller" });

    await expect(look(to)).resolves.toMatchObject({ relation: "stranger" });
    expect(new URL(profileReads(unipile)[0]?.url ?? "").pathname).toBe(
      `/v2/${accountId}/users/odalys-m%C3%BCller`,
    );
  });

  it("is read once a day however often and at once the lead is opened", async () => {
    const to = await seed();
    await Promise.all([look(to), look(to), look(to)]);
    vi.setSystemTime(Date.now() + time.ONE_DAY - time.ONE_MINUTE);
    await look(to);
    expect(profileReads(unipile)).toHaveLength(1);

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE" });
    await expect(look(to)).resolves.toMatchObject({ isAccepted: false, relation: "connected" });
    expect(profileReads(unipile)).toHaveLength(2);
  });

  it("is read again 15 seconds after they asked, since the member accepts on LinkedIn", async () => {
    const to = await seed({ request: "received" });
    await look(to);
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    vi.setSystemTime(Date.now() + time.FIFTEEN_SECONDS - 1);
    await expect(look(to)).resolves.toMatchObject({ relation: "asked" });
    expect(profileReads(unipile)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1);

    await expect(look(to)).resolves.toMatchObject({ isAccepted: false, relation: "connected" });
    vi.setSystemTime(Date.now() + time.FIFTEEN_SECONDS);
    await look(to);
    expect(profileReads(unipile)).toHaveLength(2);
  });

  it("is read again five times a day at most while they wait, however often the member comes back", async () => {
    const to = await seed({ request: "received" });
    const found = [];

    for (let minute = 0; minute < 60; minute += 1) {
      found.push((await look(to))?.relation);
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    }

    expect(profileReads(unipile)).toHaveLength(6);
    expect(found).toEqual([
      ...Array.from({ length: 6 }, () => "asked"),
      ...Array.from({ length: 54 }, () => null),
    ]);
    await expect(look(await seed())).resolves.toMatchObject({ relation: "stranger" });

    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await expect(look(to)).resolves.toMatchObject({ relation: "asked" });
  });

  it("is unknown once no read is left, so that who was accepted can be written to", async () => {
    const accepted = await seed({ request: "received" });
    const waiting = await seed({ request: "received" });
    const others = await Promise.all(Array.from({ length: 38 }, async () => seed()));
    await Promise.all([accepted, waiting, ...others].map(async (to) => look(to)));
    expect(profileReads(unipile)).toHaveLength(40);
    unipile.linkedin.relate(accountId, accepted.person, {
      distance: "FIRST_DEGREE",
      request: null,
    });
    vi.setSystemTime(Date.now() + time.ONE_HOUR);

    await expect(look(accepted)).resolves.toMatchObject({ relation: null });
    await expect(look(waiting)).resolves.toMatchObject({ relation: null });
    expect(profileReads(unipile)).toHaveLength(40);

    await client.message(member, accepted.lead, seenMessage(accepted));
    await expect(leadState(accepted.lead.id)).resolves.toMatchObject({ status: "contacted" });
    await expect(client.message(member, waiting.lead, seenMessage(waiting))).resolves.toMatchObject(
      {
        connection: { relation: "asked" },
        messages: [{ failure: null, state: "failed" }],
      },
    );
    await expect(leadState(waiting.lead.id)).resolves.toEqual(UNTOUCHED);
  }, 60_000);

  it("is unreachable when nobody is there", async () => {
    const to = await seed();
    unipile.linkedin.leave(to.person);

    await expect(look(to)).resolves.toMatchObject({ relation: "unreachable" });
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("is read again when the lead gets another profile", async () => {
    const to = await seed({ distance: "FIRST_DEGREE" });
    await look(to);
    const other = unipile.linkedin.join("robin-other");
    const address = "https://linkedin.com/in/robin-other";
    await prisma.lead.update({ where: { id: to.lead.id }, data: { personKey: address } });

    await expect(look(to)).resolves.toEqual({ address, isAccepted: false, relation: "stranger" });
    expect(other.request).toBeNull();
  });

  it("stays unknown for the day when it can't be read, and says so nowhere but in a report", async () => {
    const to = await seed();
    unipile.failNextWith(BUSY);

    await expect(look(to)).resolves.toMatchObject({ relation: null });
    await expect(look(to)).resolves.toMatchObject({ relation: null });
    expect(profileReads(unipile)).toHaveLength(1);
    expect(mockReportError).toHaveBeenCalledOnce();
    expect(JSON.stringify(mockReportError.mock.calls)).not.toContain(to.person.slug);
  });

  it("is the member's own business, not a colleague's", async () => {
    const to = await seed({ distance: "FIRST_DEGREE" });
    const { owner } = organization;
    await look(to);

    await expect(look(to, owner)).resolves.toBeNull();
    const other = await accounts.connect(unipile, owner, organization, "linkedin");
    unipile.linkedin.relate(other.accountId, to.person, { distance: "THIRD_DEGREE" });
    await expect(look(to, owner)).resolves.toMatchObject({ relation: "stranger" });
    await expect(look(to)).resolves.toMatchObject({ relation: "connected" });
  });

  it.each<[string, (to: LinkedinLead) => Promise<unknown>]>([
    ["written to", async (to) => write(to)],
    [
      "maybe written to",
      async (to) => {
        lose();
        await write(to);
      },
    ],
    [
      "written to by hand",
      async ({ lead }) =>
        prisma.lead.update({
          where: { id: lead.id },
          data: { sentChannel: "direct", sentText: "Hi", status: "contacted" },
        }),
    ],
    [
      "rejected",
      async ({ lead }) =>
        prisma.lead.update({ where: { id: lead.id }, data: { status: "rejected" } }),
    ],
    [
      "found on another site",
      async ({ lead }) =>
        prisma.lead.update({
          where: { id: lead.id },
          data: { personKey: `https://x.com/${lead.id.slice(0, 8)}` },
        }),
    ],
    [
      "found on a website",
      async ({ lead }) =>
        prisma.lead.update({
          where: { id: lead.id },
          data: {
            editedEmail: "odalys@copper.example",
            personKey: `https://${lead.id}.example`,
          },
        }),
    ],
    [
      "opened by a member whose LinkedIn is signed out",
      async () =>
        accounts.receive({ event: unipile.change(accountId, { status: "disconnected" }) }),
    ],
  ])("isn't read for a lead that was %s", async (_what, prepare) => {
    const to = await seed();
    await prepare(to);
    unipile.requests.length = 0;
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await look(to);

    expect(profileReads(unipile)).toEqual([]);
  });

  it("is read again the day after a message to them wasn't sent", async () => {
    const to = await seed();
    unipile.linkedin.refuseNext(SIGNED_OUT);
    await write(to);
    await accounts.receive({ event: unipile.change(accountId, { status: "running" }) });
    vi.setSystemTime(Date.now() + time.ONE_DAY);

    await expect(look(to)).resolves.toMatchObject({ relation: "connected" });
    expect(profileReads(unipile)).toHaveLength(2);
  });

  it("is read for at most 40 leads a day, and at any time by a press", async () => {
    const first = await seed();
    const others = await Promise.all(Array.from({ length: 40 }, async () => seed()));
    const leads = [first, ...others];
    const found = await Promise.all(leads.map(async (to) => look(to)));

    expect(profileReads(unipile)).toHaveLength(40);
    const over = leads[found.indexOf(null)];
    expect(over).toBeDefined();

    if (over !== undefined) {
      await expect(press(over)).resolves.toMatchObject({ request: { state: "sent" } });
    }
  }, 60_000);

  it("is read also before Huglead knows who the account belongs to", async () => {
    const to = await seed();
    await prisma.sendingAccount.updateMany({
      data: { providerUserId: null },
      where: { unipileAccountId: accountId },
    });

    await expect(look(to)).resolves.toMatchObject({ relation: "stranger" });
  });
});

describe("one press on Send connection request (integration)", () => {
  it("asks that person once, without a note, and leaves the lead ready", async () => {
    const to = await seed();
    await look(to);

    await expect(press(to)).resolves.toMatchObject({
      connection: { address: to.address, isAccepted: false, relation: "requested" },
      request: { channel: "direct", failure: null, sendTo: to.address, state: "sent", text: "" },
      status: httpStatus.OK,
    });

    const [call, ...others] = requestCalls();
    expect(others).toEqual([]);
    await expect(call?.json()).resolves.toEqual({ user_id: to.person.id });
    expect(unipile.linkedin.requests).toEqual([
      { accountId, at: expect.any(Number), note: null, personId: to.person.id },
    ]);
    expect(profileReads(unipile)).toHaveLength(2);
    await expect(leadState(to.lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(storedRequest(to)).resolves.toMatchObject({ personId: to.person.id });
  });

  it("asks once for many presses at the same moment, and for a repeat", async () => {
    const to = await seed();
    const answers = await Promise.all(Array.from({ length: 5 }, async () => press(to)));
    const { request } = await press(to);
    await press(to, request?.pressId);

    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => httpStatus.OK));
    expect(requestCalls()).toHaveLength(1);
  });

  it.each<[string, Partial<FakePerson>, string]>([
    ["is connected since", { distance: "FIRST_DEGREE" }, "connected"],
    ["asked the member since", { request: "received" }, "asked"],
    ["left the network", { distance: "OUT_OF_NETWORK" }, "unreachable"],
  ])("sends nothing to someone who %s, and shows that instead", async (_who, change, relation) => {
    const to = await seed();
    await look(to);
    unipile.linkedin.relate(accountId, to.person, change);

    await expect(press(to)).resolves.toMatchObject({
      connection: { isAccepted: false, relation },
      request: { failure: null, state: "failed" },
    });
    expect(requestCalls()).toEqual([]);
    await expect(leadState(to.lead.id)).resolves.toEqual(UNTOUCHED);
  });

  it("counts a request the member made by hand as sent, whether LinkedIn shows it or refuses", async () => {
    const shown = await seed();
    const refused = await seed();
    await look(shown);
    unipile.linkedin.relate(accountId, shown.person, { request: "sent" });
    unipile.linkedin.refuseNext({
      detail: "A relation request has already been sent to this user.",
      status: httpStatus.CONFLICT,
      type: "provider/conflict",
    });

    await expect(press(shown)).resolves.toMatchObject({ request: { state: "sent" } });
    expect(requestCalls()).toEqual([]);
    await expect(press(refused)).resolves.toMatchObject({
      connection: { relation: "requested" },
      request: { failure: null, state: "sent" },
    });
    expect(unipile.linkedin.requests).toEqual([]);
  });

  it.each<[string, UnipileFailure, string]>([
    [
      "LinkedIn's own limit",
      {
        detail: "You have reached the limit for relation requests.",
        status: httpStatus.FORBIDDEN,
        type: "provider/usage_limit_reached",
      },
      "request_limit",
    ],
    [
      "the three weeks after an answer",
      {
        detail:
          "This user has already handled a request from you in the past 3 weeks. Please wait until you can send a new one.",
        status: httpStatus.UNPROCESSABLE_CONTENT,
        type: "provider/unprocessable_entity",
      },
      "asked_recently",
    ],
    [
      "anything else",
      { status: httpStatus.UNPROCESSABLE_CONTENT, type: "provider/unprocessable_entity" },
      "refused",
    ],
    ["another conflict", { status: httpStatus.CONFLICT, type: "provider/conflict" }, "refused"],
  ])("says when %s stopped it, and lets it be tried again", async (_what, refusal, failure) => {
    const to = await seed();
    unipile.linkedin.refuseNext(refusal);

    const { connection, request } = await press(to);

    expect(request).toMatchObject({ failure, state: "failed" });
    expect(connection).toMatchObject({ relation: "stranger" });
    await expect(leadState(to.lead.id)).resolves.toEqual(UNTOUCHED);
    await expect(press(to, request?.pressId)).resolves.toMatchObject({
      request: { failure: null, state: "sent" },
    });
    expect(unipile.linkedin.requests).toHaveLength(1);
  });

  it("asks nobody blindly when the profile can't be read", async () => {
    const to = await seed();
    unipile.failNextWith(BUSY);

    const { request } = await press(to);

    expect(request).toMatchObject({ failure: "unavailable", state: "failed" });
    expect(requestCalls()).toEqual([]);
    await expect(press(to, request?.pressId)).resolves.toMatchObject({
      request: { state: "sent" },
    });
  });

  it("finds out that the member was signed out", async () => {
    const to = await seed();
    Object.assign(unipile.accounts.get(accountId) ?? {}, { status: "disconnected" });

    await expect(press(to)).resolves.toMatchObject({ request: { failure: null, state: "failed" } });
    const [linkedin] = await accounts.accounts(member, organization);
    expect(linkedin?.state).toBe("signed_out");
  });

  it("asks nobody when the lead has another profile by now", async () => {
    const to = await seed();
    const { id, organizationId } = to.lead;
    const response = await web(
      member,
      "POST",
      `/organizations/${organizationId}/leads/${id}/connection-request`,
      seenProfile({ address: "https://linkedin.com/in/robin" }),
    );

    expect(response.status).toBe(httpStatus.CONFLICT);
    expect(ErrorResponseSchema.parse(await response.json()).message).toBe(errors.MESSAGE_CHANGED);
    expect(profileReads(unipile)).toEqual([]);
  });

  it("asks the lead's next profile after the first one was asked", async () => {
    const to = await seed();
    const { request } = await press(to);
    const person = unipile.linkedin.join("robin-next");
    const address = "https://linkedin.com/in/robin-next";
    await prisma.lead.update({ where: { id: to.lead.id }, data: { personKey: address } });

    await press({ ...to, address }, request?.pressId);
    expect(unipile.linkedin.requests.map(({ personId }) => personId)).toEqual([
      to.person.id,
      person.id,
    ]);

    await accept(to);
    await expect(client.thread(member, to.lead)).resolves.toMatchObject({
      connection: { address, isAccepted: false, relation: "requested" },
    });
  });

  it("asks nobody for a member without a LinkedIn, who sees nothing of a colleague's request", async () => {
    const to = await seed();
    const { owner } = organization;
    await press(to);

    await expect(press(to, null, owner)).resolves.toEqual({
      connection: null,
      request: undefined,
      status: httpStatus.OK,
    });
    expect(requestCalls()).toHaveLength(1);
  });

  it("lets 10 out in 24 hours from one account, however many are pressed at once", async () => {
    const refused = await seed();
    unipile.linkedin.refuseNext({ status: httpStatus.FORBIDDEN, type: "provider/forbidden" });
    await press(refused);
    const leads = await Promise.all(Array.from({ length: 11 }, async () => seed()));

    const answers = await Promise.all(leads.map(async (to) => press(to)));
    const over = answers.filter(({ request }) => request?.state === "failed");

    expect(unipile.linkedin.requests).toHaveLength(10);
    expect(over).toHaveLength(1);
    expect(over[0]?.request).toMatchObject({ failure: "limit_reached" });
    const again = async () => press(refused, (await requestOf(refused))?.pressId);
    await expect(again()).resolves.toMatchObject({ request: { failure: "limit_reached" } });

    vi.setSystemTime(Date.now() + time.ONE_DAY + time.ONE_MINUTE);
    await expect(again()).resolves.toMatchObject({ request: { state: "sent" } });
  }, 60_000);
});

describe("a request whose result is unknown (integration)", () => {
  async function pressWithoutAnswer(): Promise<LinkedinLead> {
    const to = await seed();
    lose();
    await expect(press(to)).resolves.toMatchObject({ request: { state: "unconfirmed" } });

    return to;
  }

  async function lookLater(to: LinkedinLead, minutes: 1 | 5 | 15): Promise<void> {
    await lookAfterPress(await storedRequest(to), minutes);
  }

  it("is found on the profile, and can't be pressed again meanwhile", async () => {
    const to = await pressWithoutAnswer();
    await press(to, (await requestOf(to))?.pressId);
    await lookLater(to, 1);

    await expect(client.thread(member, to.lead)).resolves.toMatchObject({
      connection: { relation: "requested" },
      messages: [{ kind: "request", state: "sent" }],
    });
    expect(requestCalls()).toHaveLength(1);
    await expect(leadState(to.lead.id)).resolves.toEqual(UNTOUCHED);
  });

  it("isn't sent twice when saving what LinkedIn took fails", async () => {
    const to = await seed();
    const { leadConnection } = repositories;
    const save = leadConnection.saveFound.bind(leadConnection);
    vi.spyOn(leadConnection, "saveFound")
      .mockImplementationOnce(save)
      .mockRejectedValueOnce(new Error("Stopped"));

    const { request } = await press(to);
    expect(request).toMatchObject({ canCheck: true, failure: null, state: "unconfirmed" });
    await press(to, request?.pressId);
    await lookLater(to, 1);

    await expect(requestOf(to)).resolves.toMatchObject({ state: "sent" });
    expect(requestCalls()).toHaveLength(1);
  });

  it("is found when it was accepted at once", async () => {
    const to = await pressWithoutAnswer();
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    await lookLater(to, 1);

    await expect(client.thread(member, to.lead)).resolves.toMatchObject({
      connection: { isAccepted: true, relation: "connected" },
      messages: [{ state: "sent" }],
    });
  });

  it("is looked up in every sent request when the profile doesn't show it", async () => {
    for (let index = 0; index < 60; index += 1) {
      unipile.linkedin.join(`other-${String(index)}`, { request: "sent" });
    }

    const to = await pressWithoutAnswer();
    unipile.answerNextWith(async () =>
      Response.json({ id: to.person.id, specifics: { network_distance: "SECOND_DEGREE" } }),
    );
    await lookLater(to, 1);

    await expect(requestOf(to)).resolves.toMatchObject({ state: "sent" });
    const lists = unipile.requests.filter(
      ({ method, url }) => method === "GET" && REQUESTS.test(new URL(url).pathname),
    );
    expect(lists.map(({ url }) => new URL(url).searchParams.get("offset"))).toEqual(["0", "50"]);
    expect(lists.every(({ headers }) => headers.get("cache-control") === "no-cache")).toBe(true);
  });

  it("can be sent again once neither the profile nor the list knows it", async () => {
    const to = await pressWithoutAnswer();
    forgetRequest(to);
    await lookLater(to, 15);

    const request = await requestOf(to);
    expect(request).toMatchObject({ canCheck: true, state: "not_found" });
    await Promise.all([press(to, request?.pressId), press(to, request?.pressId)]);
    await expect(requestOf(to)).resolves.toMatchObject({ state: "sent" });
    expect(requestCalls()).toHaveLength(2);
  });

  it("is sent by a new press only when it still can't be found", async () => {
    const to = await pressWithoutAnswer();
    forgetRequest(to);
    await lookLater(to, 15);
    unipile.linkedin.relate(accountId, to.person, { request: "sent" });

    const missing = await requestOf(to);
    await expect(press(to, missing?.pressId)).resolves.toMatchObject({
      request: { pressId: missing?.pressId, state: "sent" },
    });
    expect(requestCalls()).toHaveLength(1);
  });

  it("is never sent again while it can't be looked up", async () => {
    const to = await pressWithoutAnswer();
    unipile.failNextWith(SIGNED_OUT);
    await lookLater(to, 15);

    const request = await requestOf(to);
    expect(request).toMatchObject({ canCheck: true, state: "unchecked" });
    await press(to, request?.pressId);
    expect(requestCalls()).toHaveLength(1);

    await client.check(member, to.lead, "direct");
    await expect(requestOf(to)).resolves.toMatchObject({ state: "sent" });
  });

  describe("to a profile the lead doesn't have any more", () => {
    async function changeProfile(to: LinkedinLead): Promise<LinkedinLead> {
      const person = unipile.linkedin.join("robin-next");
      const address = "https://linkedin.com/in/robin-next";
      await prisma.lead.update({ where: { id: to.lead.id }, data: { personKey: address } });

      return { ...to, address, person };
    }

    function askedPeople(): string[] {
      return unipile.linkedin.requests.map(({ personId }) => personId);
    }

    it.each([5, 19])("holds the next one back for %i minutes, and says so", async (minutes) => {
      const to = await pressWithoutAnswer();
      const next = await changeProfile(to);
      vi.setSystemTime(Date.now() + minutes * time.ONE_MINUTE);

      await expect(press(next, (await requestOf(to))?.pressId)).resolves.toMatchObject({
        request: { sendTo: to.address, state: "unconfirmed" },
      });
      expect(askedPeople()).toEqual([to.person.id]);
    });

    it.each([20, 600])("lets the next one out after %i minutes without a look", async (minutes) => {
      const to = await pressWithoutAnswer();
      vi.setSystemTime(Date.now() + minutes * time.ONE_MINUTE);
      const lost = await requestOf(to);
      expect(lost).toMatchObject({ state: "unchecked" });
      await press(to, lost?.pressId);
      expect(askedPeople()).toEqual([to.person.id]);

      const next = await changeProfile(to);
      const answers = await Promise.all([press(next, lost?.pressId), press(next, lost?.pressId)]);
      expect(answers.map(({ status }) => status)).toEqual([httpStatus.OK, httpStatus.OK]);
      await expect(requestOf(to)).resolves.toMatchObject({
        sendTo: next.address,
        state: "sent",
      });
      expect(askedPeople()).toEqual([to.person.id, next.person.id]);
    });

    it("lets the next one out at once when the first wasn't found, and shows up after all", async () => {
      const to = await pressWithoutAnswer();
      forgetRequest(to);
      await lookLater(to, 15);
      unipile.linkedin.relate(accountId, to.person, { request: "sent" });
      const next = await changeProfile(to);

      await expect(press(next, (await requestOf(to))?.pressId)).resolves.toMatchObject({
        request: { sendTo: next.address, state: "sent" },
      });
      expect(askedPeople()).toContain(next.person.id);
    });
  });

  it("isn't looked for when the profile was never read", async () => {
    const to = await seed();
    await press(to);
    await prisma.leadMessage.updateMany({
      data: { personId: null, state: "sending" },
      where: { leadId: to.lead.id },
    });
    unipile.requests.length = 0;
    await lookLater(to, 15);

    await expect(requestOf(to)).resolves.toMatchObject({ state: "not_found" });
    expect(unipile.requests).toEqual([]);
  });

  it("asks nobody when a newer press took over", async () => {
    const to = await seed();
    vi.spyOn(repositories.leadMessage, "savePerson").mockResolvedValueOnce(false);

    await expect(press(to)).resolves.toMatchObject({ request: { failure: "unavailable" } });
    expect(requestCalls()).toEqual([]);
  });
});

describe("a lead who accepts (integration)", () => {
  it("is shown in the panel and named above the list, and gets nothing by itself", async () => {
    const to = await seed();
    await press(to);
    await expect(acceptedLeads()).resolves.toEqual([]);
    vi.setSystemTime(Date.now() + 3 * time.ONE_DAY);
    sentJobs.length = 0;
    unipile.requests.length = 0;

    await accept(to);

    await expect(client.thread(member, to.lead)).resolves.toMatchObject({
      connection: { isAccepted: true, relation: "connected" },
    });
    await expect(acceptedLeads()).resolves.toEqual([{ leadId: to.lead.id, name: "Odalys Renner" }]);
    await expect(acceptedLeads(organization.owner)).resolves.toEqual([]);
    expect(unipile.requests).toEqual([]);
    expect(sentJobs).toEqual([]);
    await expect(leadState(to.lead.id)).resolves.toEqual(UNTOUCHED);

    await client.message(member, to.lead, seenMessage(to));
    await expect(acceptedLeads()).resolves.toEqual([]);
  });

  it("is one acceptance when LinkedIn tells it twice, or late after the panel saw it", async () => {
    const to = await seed();
    await press(to);
    await accept(to);
    const [before] = await prisma.leadConnection.findMany({ where: { leadId: to.lead.id } });
    vi.setSystemTime(Date.now() + 6 * time.ONE_HOUR);
    await accept(to);

    await expect(
      prisma.leadConnection.findFirst({ where: { leadId: to.lead.id } }),
    ).resolves.toMatchObject({ acceptedAt: before?.acceptedAt });
  });

  it("is seen by the panel itself when LinkedIn never tells, at most every 6 hours", async () => {
    const to = await seed();
    await press(to);
    unipile.linkedin.relate(accountId, to.person, { distance: "FIRST_DEGREE", request: null });
    vi.setSystemTime(Date.now() + 6 * time.ONE_HOUR - 1);
    await expect(look(to)).resolves.toMatchObject({ relation: "requested" });
    vi.setSystemTime(Date.now() + 1);

    await expect(look(to)).resolves.toMatchObject({ isAccepted: true, relation: "connected" });
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await expect(look(to)).resolves.toMatchObject({ isAccepted: true, relation: "connected" });
  });

  it("isn't named any more once the lead is someone else", async () => {
    const to = await seed();
    await press(to);
    await accept(to);
    await prisma.lead.update({
      where: { id: to.lead.id },
      data: { personKey: "https://linkedin.com/in/robin-instead" },
    });

    await expect(acceptedLeads()).resolves.toEqual([]);
  });

  it("is one of at most five names", async () => {
    for (let index = 0; index < 6; index += 1) {
      const to = await seed();
      await press(to);
      vi.setSystemTime(Date.now() + time.ONE_MINUTE);
      await accept(to);
    }

    await expect(acceptedLeads()).resolves.toHaveLength(5);
  }, 30_000);
});

describe("a connection Huglead didn't ask for (integration)", () => {
  async function expectNoTrace(person: FakePerson, from = accountId): Promise<void> {
    sentJobs.length = 0;
    mockReportError.mockClear();
    const before = await everyStoredWord();
    const event = unipile.connect(from, person);
    let status = 0;
    const lines = await captureConsoleLines(async () => {
      ({ status } = await accounts.deliver(event));
      await settleBackgroundWork();
    });

    expect(status).toBe(httpStatus.OK);
    expect(sentJobs).toEqual([]);
    expect(lines.join("\n")).not.toContain(person.id);
    expect(mockReportError).not.toHaveBeenCalled();
    expect(mockReportMessage).not.toHaveBeenCalled();
    await expect(everyStoredWord()).resolves.toBe(before);
  }

  it("leaves no trace for a stranger, a lead nobody asked, or another account", async () => {
    await expectNoTrace(unipile.linkedin.join("a-friend"));

    const opened = await seed();
    await look(opened);
    await expectNoTrace(opened.person);

    const asked = await seed();
    await press(asked);
    const { accountId: other } = await accounts.connect(
      unipile,
      organization.owner,
      organization,
      "linkedin",
    );
    await expectNoTrace(asked.person, other);
  });

  it("says nothing of an event that can't be read, but its type", async () => {
    const event = unipile.event("relation.new", accountId, { user: "a-private-name" });

    expect((await accounts.deliver(event)).status).toBe(httpStatus.BAD_REQUEST);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "A Unipile event can't be read",
      "error",
      { extra: { type: "relation.new" } },
    );
  });
});
