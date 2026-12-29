import { httpStatus, time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import type { FakeUnipile, UnipileEvent } from "../helpers/fake-unipile.js";
import { routeAddress } from "../helpers/fetch-routes.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { returnedIds, sendingClient, setUpSending } from "../helpers/sending.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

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
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");
const { askForMissedEvents } = await import("../../src/engine/sending/missed-events.js");

const { accounts, confirm, connect, link, receive } = sendingClient(
  app,
  sessionClient(app, mockGetSession),
);

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;

async function linkedinState(): Promise<string | undefined> {
  const listed = await accounts(member, organization);
  return listed.find(({ kind }) => kind === "linkedin")?.state;
}

function eventOf(accountId: string): UnipileEvent {
  return unipile.event("account.locked", accountId, { timestamp: new Date().toISOString() });
}

function later(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  serveDurableObjects();
  sentJobs.length = 0;
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  await prisma.sendingAccount.deleteMany();
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("events Unipile couldn't deliver (integration)", () => {
  it("come again, take effect, and aren't asked for once they worked", async () => {
    const { accountId } = await connect(unipile, member, organization);
    unipile.miss(unipile.change(accountId, { status: "disconnected" }));
    await expect(linkedinState()).resolves.toBe("connected");

    await askForMissedEvents();
    const [event, ...others] = unipile.replays.splice(0);
    expect(others).toEqual([]);
    await receive({ event: event ?? eventOf(accountId) });

    await expect(linkedinState()).resolves.toBe("signed_out");
    later(time.ONE_HOUR);
    await askForMissedEvents();
    expect(unipile.replays).toEqual([]);
  });

  it("come again for a first login, when nothing is connected yet", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    unipile.miss(login.event);
    await confirm(member, organization, returnedIds(login.returnUrl));

    await askForMissedEvents();
    expect(unipile.replays).toEqual([login.event]);
    await receive(login);

    await expect(linkedinState()).resolves.toBe("connected");
  });

  it("are asked for once an hour at most while they keep failing", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const event = eventOf(accountId);

    unipile.miss(event);
    await askForMissedEvents();
    unipile.miss(event);
    later(time.ONE_HOUR - 1);
    await askForMissedEvents();
    expect(unipile.replays).toEqual([event]);

    later(1);
    await askForMissedEvents();
    expect(unipile.replays).toEqual([event, event]);
  });

  it("are asked for up to 100 at a time, whatever was asked for before", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const events = Array.from({ length: 205 }, () => eventOf(accountId));
    events.forEach((event) => unipile.miss(event));

    await askForMissedEvents();
    expect(unipile.replays).toHaveLength(100);

    unipile.replays.splice(0).forEach((event) => unipile.miss(event));
    await askForMissedEvents();
    expect(unipile.replays).toHaveLength(100);

    unipile.replays.splice(0).forEach((event) => unipile.miss(event));
    await askForMissedEvents();
    expect(unipile.replays).toHaveLength(5);
  });

  it("are asked for one by one, so that a refused one holds back no other", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const [refused, other] = [eventOf(accountId), eventOf(accountId)];
    const refusedId = unipile.miss(refused);
    unipile.miss(other);
    routeAddress(`https://api.unipile.com/v2/webhooks/events/${refusedId}/replay`, async () =>
      Response.json({ type: "api/internal_error" }, { status: httpStatus.INTERNAL_SERVER_ERROR }),
    );

    await askForMissedEvents();

    expect(unipile.replays).toEqual([other]);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { eventId: refusedId, phase: "unipile_replay" },
    });
  });

  it("from longer ago than a week stay lost", async () => {
    const { accountId } = await connect(unipile, member, organization);
    unipile.miss(eventOf(accountId), new Date(Date.now() - time.ONE_WEEK - 1));

    await askForMissedEvents();

    expect(unipile.replays).toEqual([]);
  });
});

describe("when there is nobody to ask about missed events (integration)", () => {
  it("asks nothing while no one has an account or a login", async () => {
    await askForMissedEvents();

    expect(unipile.requests).toEqual([]);
  });

  it("asks nothing without a key", async () => {
    await connect(unipile, member, organization);
    const asked = unipile.requests.length;
    env.UNIPILE_API_KEY = undefined;

    await askForMissedEvents();

    expect(unipile.requests).toHaveLength(asked);
  });

  it.each([
    { name: "is switched off", change: { enabled: false } },
    {
      name: "belongs to someone else",
      change: { url: "https://example.com/api/webhooks/unipile" },
    },
    { name: "has an address that can't be read", change: { url: "somewhere" } },
  ])("reports once a day that the endpoint $name", async ({ change }) => {
    await connect(unipile, member, organization);
    Object.assign(unipile.endpoints[0] ?? {}, change);

    await askForMissedEvents();
    later(time.FIVE_MINUTES);
    await askForMissedEvents();

    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "Unipile has no enabled webhook endpoint for Huglead",
      "error",
    );
    expect(unipile.replays).toEqual([]);
  });
});
