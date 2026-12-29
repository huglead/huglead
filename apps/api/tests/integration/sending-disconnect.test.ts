import { httpStatus, time } from "@huglead/shared/constants";
import type { SendingAccountDto } from "@huglead/shared/dtos";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import type { FakeUnipile, Login } from "../helpers/fake-unipile.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedBetaOrganization,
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
const { prisma } = await import("@huglead/db");
const { endOldAttempts } = await import("../../src/engine/sending/attempts.js");
const { finishRemovedAccounts } = await import("../../src/engine/sending/removed-accounts.js");

const web = sessionClient(app, mockGetSession);
const { accounts, confirm, connect, deliver, disconnect, link, receive, runJobs, start } =
  sendingClient(app, web);

const OUTAGES = [
  { name: "can't be reached", answer: async () => Promise.reject(new TypeError("fetch failed")) },
  {
    name: "answers with an error",
    answer: async () =>
      Response.json({ type: "api/internal_error" }, { status: httpStatus.INTERNAL_SERVER_ERROR }),
  },
  { name: "says it didn't work", answer: async () => Response.json({ success: false }) },
];

let unipile: FakeUnipile;
let organization: OrganizationRoster;
let member: SessionTestUser;

async function connectionOf(user: SessionTestUser, kind: SendingAccountDto["kind"] = "linkedin") {
  const account = (await accounts(user, organization)).find((listed) => listed.kind === kind);

  if (account === undefined) {
    throw new Error(`No ${kind} row`);
  }

  return account;
}

async function stateOf(user = member, kind?: SendingAccountDto["kind"]): Promise<string> {
  return (await connectionOf(user, kind)).state;
}

async function leaveBehind(user = member, kind?: SendingAccountDto["kind"]): Promise<number> {
  const { id } = await connectionOf(user, kind);
  const status = await disconnect(user, organization, id ?? "");
  await settleBackgroundWork();

  return status;
}

async function logInWithoutReturning(user = member): Promise<Login> {
  return unipile.logIn(await link(user, organization, "linkedin"));
}

function deletedIds(): string[] {
  return unipile.requests
    .filter(({ method }) => method === "DELETE")
    .map(({ url }) => decodeURIComponent(url.split("/").at(-1) ?? ""));
}

function later(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function rowCount(): Promise<number> {
  return prisma.sendingAccount.count();
}

async function heldIds(): Promise<Array<string | null>> {
  const held = { unipileAccountId: { not: null } };
  const rows = await prisma.sendingAccount.findMany({ where: held });

  return rows.map(({ unipileAccountId }) => unipileAccountId);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  sentJobs.length = 0;
  mockReportError.mockClear();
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

describe("disconnecting an account (integration)", () => {
  it("deletes it at Unipile and leaves the member's other account alone", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const mailbox = await connect(unipile, member, organization, "email");

    await expect(leaveBehind()).resolves.toBe(httpStatus.OK);

    await expect(connectionOf(member)).resolves.toMatchObject({ id: null, state: "not_connected" });
    await expect(stateOf(member, "email")).resolves.toBe("connected");
    expect([...unipile.accounts.keys()]).toEqual([mailbox.accountId]);
    expect(deletedIds()).toEqual([accountId]);
    await expect(heldIds()).resolves.toEqual([mailbox.accountId]);
  });

  it("works after the plan ended, for the member's own account alone", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const { id } = await connectionOf(member);
    await endPlan(organization);

    await expect(disconnect(organization.admin, organization, id ?? "")).resolves.toBe(
      httpStatus.NOT_FOUND,
    );
    await expect(stateOf()).resolves.toBe("connected");
    await expect(leaveBehind()).resolves.toBe(httpStatus.OK);

    await expect(stateOf()).resolves.toBe("not_connected");
    expect(deletedIds()).toEqual([accountId]);
  });

  it("lets a new account in at once", async () => {
    await connect(unipile, member, organization);
    await leaveBehind();
    later(time.ONE_SECOND);

    const { accountId } = await connect(unipile, member, organization);

    await expect(stateOf()).resolves.toBe("connected");
    expect([...unipile.accounts.keys()]).toEqual([accountId]);
  });

  it("is done once, however often it is asked for", async () => {
    await connect(unipile, member, organization);
    const { id } = await connectionOf(member);

    const answers = [
      await disconnect(member, organization, id ?? ""),
      await disconnect(member, organization, id ?? ""),
    ];

    expect(answers).toEqual([httpStatus.OK, httpStatus.NOT_FOUND]);
  });

  it("refuses everyone but the member, the owner included", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const { id } = await connectionOf(member);
    const other = await seedPaidOrganization();

    const answers = [
      await disconnect(organization.owner, organization, id ?? ""),
      await disconnect(organization.admin, organization, id ?? ""),
      await disconnect(other.owner, organization, id ?? ""),
      await disconnect(other.owner, other, id ?? ""),
    ];

    expect(new Set(answers)).toEqual(new Set([httpStatus.NOT_FOUND]));
    await expect(stateOf()).resolves.toBe("connected");
    expect(unipile.accounts.has(accountId)).toBe(true);
  });

  it("can't disconnect a login that isn't finished", async () => {
    await link(member, organization, "linkedin");
    const attempt = await prisma.sendingAccount.findFirstOrThrow();

    await expect(disconnect(member, organization, attempt.id)).resolves.toBe(httpStatus.NOT_FOUND);
  });

  it.each(OUTAGES)("ends at once when Unipile $name, and is finished later", async ({ answer }) => {
    const { accountId, event } = await connect(unipile, member, organization);
    unipile.answerNextWith(answer);

    await expect(leaveBehind()).resolves.toBe(httpStatus.OK);

    await expect(stateOf()).resolves.toBe("not_connected");
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { phase: "sending_account_delete", sendingAccountId: expect.any(String) },
    });
    expect(unipile.accounts.has(accountId)).toBe(true);

    await receive({ event });
    await expect(stateOf()).resolves.toBe("not_connected");
    expect(unipile.accounts.has(accountId)).toBe(false);
  });

  it("lets a morning run finish what Unipile's outage left, next to a new account", async () => {
    const left = await connect(unipile, member, organization);
    unipile.answerNextWith(async () => Promise.reject(new TypeError("fetch failed")));
    await leaveBehind();
    later(time.ONE_SECOND);
    unipile.answerNextWith(async () => Promise.reject(new TypeError("fetch failed")));
    await start(member, organization, "linkedin");
    await settleBackgroundWork();
    expect(unipile.accounts.has(left.accountId)).toBe(true);

    later(time.ONE_DAY);
    const mailbox = await connect(unipile, member, organization, "email");
    await finishRemovedAccounts();

    expect([...unipile.accounts.keys()]).toEqual([mailbox.accountId]);
    await expect(stateOf(member, "email")).resolves.toBe("connected");
  });

  it("counts an account that Unipile no longer knows as deleted", async () => {
    const { accountId } = await connect(unipile, member, organization);
    unipile.accounts.delete(accountId);

    await leaveBehind();

    await expect(heldIds()).resolves.toEqual([]);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("tries again before the same person logs in again", async () => {
    const { accountId } = await connect(unipile, member, organization);
    unipile.answerNextWith(async () => Promise.reject(new TypeError("fetch failed")));
    await leaveBehind();
    later(time.ONE_SECOND);

    await link(member, organization, "linkedin");
    await settleBackgroundWork();

    expect(unipile.accounts.has(accountId)).toBe(false);
  });

  it("works through more accounts than fit in one go, past one that fails", async () => {
    const removedAt = new Date();
    const ids = Array.from({ length: 23 }, () => unipile.addAccount("linkedin").id);
    await prisma.sendingAccount.createMany({
      data: ids.map((unipileAccountId) => ({
        attemptedAt: removedAt,
        kind: "linkedin",
        removedAt,
        state: unipileAccountId,
        unipileAccountId,
      })),
    });
    unipile.failNextWith({ status: httpStatus.BAD_GATEWAY, type: "api/proxy_error" });

    await finishRemovedAccounts();

    expect(unipile.accounts.size).toBe(1);
    await expect(heldIds()).resolves.toEqual([...unipile.accounts.keys()]);
    await finishRemovedAccounts();
    expect(unipile.accounts.size).toBe(0);
  });
});

describe("an account whose member or organization goes (integration)", () => {
  const orgPath = () => `/organizations/${organization.organizationId}`;

  it.each([
    {
      name: "leaves",
      go: async () => web(member, "POST", `${orgPath()}/leave`),
    },
    {
      name: "is removed",
      go: async () => web(organization.owner, "DELETE", `${orgPath()}/members/${member.id}`),
    },
  ])("is deleted at Unipile when its member $name", async ({ go }) => {
    await connect(unipile, member, organization);
    await connect(unipile, member, organization, "email");
    const kept = await connect(unipile, organization.owner, organization);

    expect((await go()).status).toBe(httpStatus.OK);
    await expect(
      prisma.sendingAccount.count({
        where: { connectedAt: { not: null }, userId: member.id },
      }),
    ).resolves.toBe(0);
    await settleBackgroundWork();

    expect([...unipile.accounts.keys()]).toEqual([kept.accountId]);
    await expect(stateOf(organization.owner)).resolves.toBe("connected");
  });

  it("is deleted at Unipile with every other one of a deleted organization", async () => {
    organization = await seedBetaOrganization();
    const other = await seedPaidOrganization();
    await prisma.organizationMember.create({
      data: { organizationId: other.organizationId, role: "member", userId: organization.owner.id },
    });
    await connect(unipile, organization.member, organization);
    await connect(unipile, organization.owner, organization, "email");
    const kept = await connect(unipile, organization.owner, other);

    const deleted = await web(organization.owner, "DELETE", orgPath());
    await settleBackgroundWork();

    expect(deleted.status).toBe(httpStatus.OK);
    expect([...unipile.accounts.keys()]).toEqual([kept.accountId]);
    await expect(heldIds()).resolves.toEqual([kept.accountId]);
  });

  it("is deleted at Unipile when it arrives after its member left", async () => {
    const login = await logInWithoutReturning();
    await web(member, "POST", `${orgPath()}/leave`);
    await settleBackgroundWork();
    expect(unipile.accounts.has(login.accountId)).toBe(true);

    await receive(login);

    expect(unipile.accounts.size).toBe(0);
  });

  it.each([
    {
      name: "the member's row",
      go: async () => prisma.user.delete({ where: { id: member.id } }),
    },
    {
      name: "the membership",
      go: async () => prisma.organizationMember.deleteMany({ where: { userId: member.id } }),
    },
    {
      name: "the organization's row",
      go: async () => prisma.organization.delete({ where: { id: organization.organizationId } }),
    },
  ])("is deleted at Unipile the morning after $name went by hand", async ({ go }) => {
    const other = await seedPaidOrganization();
    await connect(unipile, member, organization);
    const kept = await connect(unipile, other.member, other);

    await go();
    await finishRemovedAccounts();

    expect([...unipile.accounts.keys()]).toEqual([kept.accountId]);
    await expect(heldIds()).resolves.toEqual([kept.accountId]);
  });
});

describe("a login that never became a connection (integration)", () => {
  it("is deleted at Unipile an hour later, not before", async () => {
    const { accountId } = await connect(unipile, member, organization, "email");
    const login = await logInWithoutReturning();
    await receive(login);

    later(time.ONE_HOUR - 1);
    await endOldAttempts();
    expect(unipile.accounts.size).toBe(2);

    later(1);
    await endOldAttempts();
    expect([...unipile.accounts.keys()]).toEqual([accountId]);
    await expect(stateOf(member, "email")).resolves.toBe("connected");
  });

  it("is deleted at Unipile when it arrives days later", async () => {
    const login = await logInWithoutReturning();
    later(6 * time.ONE_DAY);
    await endOldAttempts();

    await receive(login);
    await endOldAttempts();

    expect(unipile.accounts.size).toBe(0);
    await expect(heldIds()).resolves.toEqual([]);
  });

  it("is asked for at Unipile once in five minutes' runs, then again in the morning", async () => {
    await receive(await logInWithoutReturning());
    later(time.ONE_HOUR);
    unipile.failNextWith({ status: httpStatus.BAD_GATEWAY, type: "api/proxy_error" });
    await endOldAttempts();
    later(time.FIVE_MINUTES);
    await endOldAttempts();

    expect(deletedIds()).toHaveLength(1);
    expect(unipile.accounts.size).toBe(1);

    await finishRemovedAccounts();
    expect(unipile.accounts.size).toBe(0);
  });

  it("is deleted at Unipile at once when it came through an older link", async () => {
    const early = await logInWithoutReturning();
    await receive(early);
    later(time.ONE_SECOND);
    const late = await logInWithoutReturning();
    later(time.ONE_SECOND);

    const newest = await connect(unipile, member, organization);
    await settleBackgroundWork();
    expect(unipile.accounts.has(early.accountId)).toBe(false);
    await receive(late);

    expect([...unipile.accounts.keys()]).toEqual([newest.accountId]);
    const returned = await confirm(member, organization, returnedIds(late.returnUrl));
    expect(returned.status).toBe(httpStatus.CONFLICT);

    await leaveBehind();
    await expect(stateOf()).resolves.toBe("not_connected");
  });

  it("is deleted at Unipile when it is the second one through a link", async () => {
    const hostedPage = await link(member, organization, "linkedin");
    const own = unipile.logIn(hostedPage);
    const second = unipile.logIn(hostedPage);
    await receive(own);

    unipile.failNextWith({ status: httpStatus.BAD_GATEWAY, type: "api/proxy_error" });
    await receive(second);
    expect(unipile.accounts.has(second.accountId)).toBe(true);
    await receive(second);

    expect([...unipile.accounts.keys()]).toEqual([own.accountId]);
    await confirm(member, organization, returnedIds(own.returnUrl));
    await expect(stateOf()).resolves.toBe("connected");
  });

  it("is deleted at Unipile when it comes through a link whose first account is gone", async () => {
    const hostedPage = await link(member, organization, "linkedin");
    const first = unipile.logIn(hostedPage);
    await receive(first);
    await confirm(member, organization, returnedIds(first.returnUrl));
    await leaveBehind();
    const second = unipile.logIn(hostedPage);

    await receive(second);
    await receive(first);

    expect(unipile.accounts.size).toBe(0);
    await expect(heldIds()).resolves.toEqual([]);
    await expect(stateOf()).resolves.toBe("not_connected");
  });

  it("is deleted at Unipile when its attempt is gone before the job runs", async () => {
    const login = await logInWithoutReturning();
    await deliver(login.event);
    await prisma.sendingAccount.deleteMany();

    await runJobs();

    expect(unipile.accounts.size).toBe(0);
  });

  it("never costs a connected account that another login names", async () => {
    const { accountId } = await connect(unipile, member, organization);
    const page = await link(organization.owner, organization, "linkedin");
    const { state } = returnedIds(unipile.logIn(page).returnUrl);
    const event = unipile.event("account.add", accountId, { account: { id: accountId }, state });

    await receive({ event });
    await deliver(event);
    await prisma.sendingAccount.deleteMany({ where: { state } });
    await runJobs();

    expect(deletedIds()).toEqual([]);
    await expect(stateOf()).resolves.toBe("connected");
  });

  it("is forgotten once Unipile can't deliver its event any more", async () => {
    await link(member, organization, "linkedin");

    later(time.ONE_WEEK);
    await endOldAttempts();
    await expect(rowCount()).resolves.toBe(1);

    later(time.ONE_HOUR + 1);
    await endOldAttempts();
    await expect(rowCount()).resolves.toBe(0);
  });
});

describe("an account deleted in Unipile's dashboard (integration)", () => {
  it("isn't connected any more, and keeps nothing of the person", async () => {
    const { accountId } = await connect(unipile, member, organization);

    await receive({ event: unipile.remove(accountId) });

    await expect(stateOf()).resolves.toBe("not_connected");
    await expect(prisma.sendingAccount.findMany()).resolves.toEqual([
      expect.objectContaining({ name: null, providerUserId: null, unipileAccountId: null }),
    ]);
    later(time.ONE_WEEK + time.ONE_HOUR + 1);
    await endOldAttempts();
    await expect(rowCount()).resolves.toBe(0);
  });

  it("doesn't look at an account again that is on its way out", async () => {
    const { accountId } = await connect(unipile, member, organization);
    unipile.answerNextWith(async () => Promise.reject(new TypeError("fetch failed")));
    await leaveBehind();
    const asked = unipile.requests.length;

    await receive({ event: unipile.change(accountId, { status: "disconnected" }) });

    expect(unipile.requests).toHaveLength(asked);
  });
});

describe("accounts Huglead didn't connect (integration)", () => {
  const steps = {
    connectOwn: async () => {
      later(time.ONE_SECOND);

      if ((await stateOf()) === "not_connected") {
        await connect(unipile, member, organization);
      }
    },
    disconnectOwn: async () => {
      if ((await stateOf()) === "connected") {
        await leaveBehind();
      }
    },
    leaveLoginOpen: async () => {
      later(time.ONE_SECOND);

      if ((await stateOf()) === "not_connected") {
        await receive(await logInWithoutReturning());
      }
    },
    addByHand: async (foreignId: string) =>
      receive({ event: unipile.event("account.add", foreignId, { account: { id: foreignId } }) }),
    addWithForeignState: async (foreignId: string) =>
      receive({
        event: unipile.event("account.add", foreignId, {
          account: { id: foreignId },
          state: "somebody-else",
        }),
      }),
    changeForeign: async (foreignId: string) =>
      receive({ event: unipile.change(foreignId, { status: "disconnected" }) }),
    claimForeign: async (foreignId: string) => {
      later(time.ONE_SECOND);

      if ((await stateOf()) === "not_connected") {
        const { state } = returnedIds((await logInWithoutReturning()).returnUrl);
        await confirm(member, organization, { accountId: foreignId, state });
      }
    },
    runFiveMinutes: async () => {
      later(time.ONE_HOUR);
      await endOldAttempts();
    },
    runMorning: async () => finishRemovedAccounts(),
  };

  it("are never deleted or changed, whatever happens around them", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...Object.values(steps)), { maxLength: 7, minLength: 2 }),
        async (run) => {
          const foreignId = unipile.addAccount("linkedin").id;

          for (const step of run) {
            await step(foreignId);
          }

          await settleBackgroundWork();
          const named = await Promise.all(
            unipile.requests
              .filter(({ method }) => method !== "GET")
              .map(async (request) => `${request.url} ${await request.clone().text()}`),
          );

          expect(unipile.accounts.has(foreignId)).toBe(true);
          expect(named.filter((request) => request.includes(foreignId))).toEqual([]);
        },
      ),
      { numRuns: 15 },
    );
  });
});
