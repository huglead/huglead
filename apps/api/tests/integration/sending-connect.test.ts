import { httpStatus, time } from "@huglead/shared/constants";
import type { SendingAccountDto } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import type { FakeUnipile, Login } from "../helpers/fake-unipile.js";
import {
  endPlan,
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

const web = sessionClient(app, mockGetSession);
const {
  accounts,
  confirm,
  connect: connectTo,
  deliver,
  link,
  receive,
  runJobs,
  start,
} = sendingClient(app, web);

const NOT_CONNECTED = { state: "not_connected", name: null, isSlow: false };
const CONNECTING = { state: "connecting", name: null, isSlow: false };
const CONNECTED = { state: "connected", name: "Ada Lovelace", isSlow: false };
const OUTAGES = [
  {
    name: "an error of its own",
    status: httpStatus.INTERNAL_SERVER_ERROR,
    type: "api/internal_error",
  },
  { name: "an expired key", status: httpStatus.UNAUTHORIZED, type: "api/expired_authorization" },
  { name: "a missing key", status: httpStatus.UNAUTHORIZED, type: "api/missing_authorization" },
  {
    name: "an ended subscription",
    status: httpStatus.FORBIDDEN,
    type: "api/inactive_subscription",
  },
  { name: "a full plan", status: httpStatus.CONFLICT, type: "api/account_limit_reached" },
] as const;

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;

async function linkedin(
  user = member,
): Promise<Omit<SendingAccountDto, "id" | "kind"> | undefined> {
  const listed = await accounts(user, organization);
  const found = listed.find(({ kind }) => kind === "linkedin");

  return found && { state: found.state, name: found.name, isSlow: found.isSlow };
}

async function comeBack({ returnUrl }: Pick<Login, "returnUrl">, user = member): Promise<number> {
  return (await confirm(user, organization, returnedIds(returnUrl))).status;
}

async function connect(user = member, kind?: SendingAccountDto["kind"]): Promise<Login> {
  return connectTo(unipile, user, organization, kind);
}

async function rows() {
  return prisma.sendingAccount.findMany({ orderBy: { id: "asc" } });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  sentJobs.length = 0;
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  await prisma.sendingAccount.deleteMany();
  unipile = setUpSending();
  organization = await seedPaidOrganization();
  ({ member } = organization);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("connecting an account (integration)", () => {
  it("asks Unipile for a login that ends on the page the member left", async () => {
    const answer = await start(member, organization, "linkedin");

    expect(answer.status).toBe(httpStatus.OK);
    const [[hostedPage, asked] = []] = [...unipile.links];
    await expect(answer.json()).resolves.toEqual({ success: true, data: { link: hostedPage } });
    expect(asked).toMatchObject({
      providers: "linkedin",
      redirect_uri: `${env.APP_URL}/roster-${organization.organizationId}/settings/sending`,
      expires_on: "2026-12-28T12:10:00.000Z",
    });
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
  });

  it("ends on the campaign's sequence when the login starts there", async () => {
    const campaignId = randomUUID();
    const path = `/organizations/${organization.organizationId}/sending/connections`;

    const answer = await web(member, "POST", path, { campaignId, kind: "linkedin" });
    expect(answer.status).toBe(httpStatus.OK);
    expect([...unipile.links.values()].map((asked) => asked.redirect_uri)).toEqual([
      `${env.APP_URL}/roster-${organization.organizationId}/settings/sequence?campaign=${campaignId}`,
    ]);

    const other = await web(member, "POST", path, {
      campaignId: "//evil.example",
      kind: "linkedin",
    });
    expect(other.status).toBe(httpStatus.BAD_REQUEST);
    expect(unipile.links.size).toBe(1);
  });

  it("connects LinkedIn once the member is back and Unipile named the account", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));

    await expect(comeBack(login)).resolves.toBe(httpStatus.OK);
    await expect(linkedin()).resolves.toEqual(CONNECTING);

    await receive(login);

    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("connects just the same when Unipile names the account before the member is back", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));

    await receive(login);
    await expect(linkedin()).resolves.toEqual(CONNECTING);

    await expect(comeBack(login)).resolves.toBe(httpStatus.OK);
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("connects a mailbox next to LinkedIn", async () => {
    await connect();
    await connect(member, "email");

    await expect(accounts(member, organization)).resolves.toEqual([
      { id: expect.any(String), kind: "linkedin", ...CONNECTED },
      { id: expect.any(String), kind: "email", ...CONNECTED, name: "ada@example.com" },
    ]);
  });

  it("connects even while Unipile doesn't answer, and gets the name later", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    await comeBack(login);
    unipile.answerNextWith(async () => Promise.reject(new TypeError("fetch failed")));
    await deliver(login.event);
    const jobs = [...sentJobs];

    await expect(runJobs()).resolves.toEqual([{ retryAfterSeconds: 30 }]);
    await expect(linkedin()).resolves.toEqual({ ...CONNECTED, name: null });

    sentJobs.push(...jobs);
    await runJobs();
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("says when connecting takes longer than usual, and gives up after an hour", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    await comeBack(login);

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await expect(linkedin()).resolves.toEqual({ ...CONNECTING, isSlow: true });

    vi.setSystemTime(Date.now() + time.ONE_HOUR);
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
    await receive(login);
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
    await expect(comeBack(login)).resolves.toBe(httpStatus.CONFLICT);
  });

  it("offers Connect again when the member never came back", async () => {
    await receive(unipile.logIn(await link(member, organization, "linkedin")));

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);

    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
  });

  it("changes nothing when the same event comes twice", async () => {
    const login = await connect();
    const before = await rows();

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await receive(login);

    const checked = { checkedAt: expect.any(Date), updatedAt: expect.any(Date) };
    await expect(rows()).resolves.toEqual(before.map((row) => ({ ...row, ...checked })));
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });
});

describe("what doesn't connect an account (integration)", () => {
  it("a state or an account nobody made", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    const ids = returnedIds(login.returnUrl);
    const invented = await confirm(member, organization, { ...ids, state: "invented" });
    const inventedEvent = unipile.event("account.add", login.accountId, {
      account: { id: login.accountId },
      state: "invented",
    });

    expect(invented.status).toBe(httpStatus.NOT_FOUND);
    await receive({ event: inventedEvent });
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);

    await receive(login);
    const foreign = await confirm(member, organization, { ...ids, accountId: "acc_invented" });
    expect(foreign.status).toBe(httpStatus.CONFLICT);

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
  });

  it("an invented account that comes back before Unipile named the real one", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    await confirm(member, organization, {
      ...returnedIds(login.returnUrl),
      accountId: "acc_invented",
    });

    await receive(login);

    await expect(linkedin()).resolves.not.toMatchObject({ state: "connected" });
  });

  it("someone else opening the return address, a teammate or a stranger", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    const other = await seedPaidOrganization();
    await receive(login);

    await expect(comeBack(login, organization.owner)).resolves.toBe(httpStatus.NOT_FOUND);
    await expect(comeBack(login, other.owner)).resolves.toBe(httpStatus.NOT_FOUND);
    const elsewhere = await confirm(other.owner, other, returnedIds(login.returnUrl));
    expect(elsewhere.status).toBe(httpStatus.NOT_FOUND);

    await expect(linkedin(organization.owner)).resolves.toEqual(NOT_CONNECTED);
    expect((await rows()).filter(({ connectedAt }) => connectedAt !== null)).toEqual([]);
  });

  it("an older link than the newest one", async () => {
    const older = unipile.logIn(await link(member, organization, "linkedin"));
    vi.setSystemTime(Date.now() + time.ONE_SECOND);
    const newest = unipile.logIn(await link(member, organization, "linkedin"));

    await receive(older);
    await expect(comeBack(older)).resolves.toBe(httpStatus.CONFLICT);
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);

    await receive(newest);
    await expect(comeBack(newest)).resolves.toBe(httpStatus.OK);
    await expect(linkedin()).resolves.toEqual(CONNECTED);
    await expect(comeBack(older)).resolves.toBe(httpStatus.CONFLICT);
  });

  it("a second login through a link that already gave an account", async () => {
    const hostedPage = await link(member, organization, "linkedin");
    const own = unipile.logIn(hostedPage);
    const victim = unipile.logIn(hostedPage, { name: "Grace Hopper" });

    await receive(own);
    await receive(victim);

    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "A second account came for one sending attempt",
      "warning",
      { extra: { sendingAccountId: expect.any(String) } },
    );
    await expect(comeBack(victim)).resolves.toBe(httpStatus.CONFLICT);
    await expect(comeBack(own)).resolves.toBe(httpStatus.OK);
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("a member whose access ended while logging in", async () => {
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    await comeBack(login);
    await prisma.organizationMember.deleteMany({ where: { userId: member.id } });

    await receive(login);

    await expect(rows()).resolves.not.toContainEqual(
      expect.objectContaining({ connectedAt: expect.any(Date), userId: member.id }),
    );
  });

  it("asking for a second account while one is connected", async () => {
    await connect();

    const answer = await start(member, organization, "linkedin");

    expect(answer.status).toBe(httpStatus.CONFLICT);
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });
});

describe("when Unipile can't make a login (integration)", () => {
  it.each(OUTAGES)("says sending isn't available after $name, and reports it", async (outage) => {
    unipile.failNextWith({ ...outage, detail: "acc_someone_else" });

    const answer = await start(member, organization, "linkedin");

    expect(answer.status).toBe(httpStatus.SERVICE_UNAVAILABLE);
    await expect(answer.text()).resolves.not.toContain("acc_someone_else");
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        cause: expect.objectContaining({
          message: `Unipile auth_link answered HTTP ${outage.status}, ${outage.type}, request req_1`,
        }),
      }),
    );
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
  });

  it("asks nobody while a key is missing", async () => {
    env.UNIPILE_API_KEY = undefined;

    const started = await start(member, organization, "linkedin");
    const confirmed = await confirm(member, organization, { accountId: "acc_1", state: "s_1" });

    expect([started.status, confirmed.status]).toEqual([
      httpStatus.SERVICE_UNAVAILABLE,
      httpStatus.SERVICE_UNAVAILABLE,
    ]);
    expect(unipile.requests).toEqual([]);
    await expect(prisma.sendingAccount.count({ where: { userId: member.id } })).resolves.toBe(0);
  });

  it("refuses a member of an organization that no longer pays", async () => {
    await endPlan(organization);

    const answer = await start(member, organization, "linkedin");

    expect(answer.status).toBe(httpStatus.PAYMENT_REQUIRED);
    expect(unipile.requests).toEqual([]);
  });
});

describe("a connected account over time (integration)", () => {
  async function become(accountId: string, status: string): Promise<void> {
    await receive({ event: unipile.change(accountId, { status }) });
  }

  it.each([
    { status: "disconnected", state: "signed_out" },
    { status: "partial", state: "signed_out" },
    { status: "errored", state: "unreachable" },
    { status: "degraded", state: "unreachable" },
    { status: "a_new_status", state: "unreachable" },
    { status: "running", state: "connected" },
  ])("is $state while Unipile calls it $status", async ({ state, status }) => {
    const { accountId } = await connect();

    await become(accountId, status);

    await expect(linkedin()).resolves.toEqual({ ...CONNECTED, state });
    expect(unipile.requests.at(-1)?.headers.get("cache-control")).toBe("no-cache");
  });

  it("isn't available while our own subscription locks it, and is reported", async () => {
    const { accountId } = await connect();
    await receive({ event: unipile.change(accountId, { is_locked: true }) });

    await expect(linkedin()).resolves.toEqual({ ...CONNECTED, state: "unavailable" });
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "Unipile locked a sending account",
      "error",
      { extra: { sendingAccountId: expect.any(String) } },
    );

    await receive({ event: unipile.change(accountId, { is_locked: false }) });
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("believes what the account says now, not the order events come in", async () => {
    const { accountId } = await connect();
    const signedOut = unipile.change(accountId, { status: "disconnected" });
    const running = unipile.change(accountId, { status: "running" });

    await receive({ event: running });
    await receive({ event: signedOut });

    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("brings the same account back after logging in again", async () => {
    const { accountId } = await connect();
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await become(accountId, "disconnected");
    const [before] = await rows();

    const login = unipile.logIn(await link(member, organization, "linkedin"));
    await expect(linkedin()).resolves.toMatchObject({ state: "signed_out" });
    await expect(comeBack(login)).resolves.toBe(httpStatus.OK);

    await expect(linkedin()).resolves.toEqual(CONNECTED);
    await receive(login);
    await expect(rows()).resolves.toEqual([
      expect.objectContaining({
        id: before?.id,
        connectedAt: before?.connectedAt,
        unipileAccountId: accountId,
      }),
    ]);
  });

  it("is connecting for a minute while Unipile still calls it signed out", async () => {
    const { accountId } = await connect();
    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await become(accountId, "disconnected");
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    unipile.change(accountId, { status: "disconnected" });
    await comeBack(login);

    await expect(linkedin()).resolves.toEqual({ ...CONNECTED, state: "connecting" });

    vi.setSystemTime(Date.now() + time.ONE_MINUTE);
    await expect(linkedin()).resolves.toEqual({ ...CONNECTED, state: "signed_out" });
  });

  it("keeps the login of a member who is back while Unipile is down", async () => {
    const { accountId } = await connect();
    await become(accountId, "disconnected");
    const login = unipile.logIn(await link(member, organization, "linkedin"));
    unipile.failNextWith({ status: httpStatus.INTERNAL_SERVER_ERROR, type: "api/internal_error" });

    await expect(comeBack(login)).resolves.toBe(httpStatus.OK);
    expect(mockReportError).toHaveBeenCalledOnce();

    await receive(login);
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });

  it("isn't connected any more once Unipile doesn't have it", async () => {
    const { accountId } = await connect();
    await become(accountId, "disconnected");
    unipile.accounts.delete(accountId);

    const answer = await start(member, organization, "linkedin");

    expect(answer.status).toBe(httpStatus.CONFLICT);
    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
    expect((await start(member, organization, "linkedin")).status).toBe(httpStatus.OK);
  });

  it("isn't connected any more when a look finds it gone", async () => {
    const { accountId } = await connect();
    const event = unipile.change(accountId, { status: "errored" });
    unipile.accounts.delete(accountId);

    await receive({ event });

    await expect(linkedin()).resolves.toEqual(NOT_CONNECTED);
  });

  it("changes nothing when the account is gone from Huglead before the look", async () => {
    const { accountId } = await connect();
    await deliver(unipile.change(accountId, { status: "errored" }));
    await prisma.sendingAccount.deleteMany();

    await runJobs();

    await expect(rows()).resolves.toEqual([]);
  });

  it("belongs to its member alone, whoever owns the organization", async () => {
    await connect();

    await expect(linkedin(organization.owner)).resolves.toEqual(NOT_CONNECTED);
    await expect(linkedin(organization.admin)).resolves.toEqual(NOT_CONNECTED);

    await connect(organization.owner);
    await expect(linkedin()).resolves.toEqual(CONNECTED);
  });
});
