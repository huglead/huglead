import { httpStatus, time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failNextSend, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import {
  ADAPTLYPOST_SECRET,
  contentAccountsClient,
  deliverAdaptlyPostEvent,
  setUpAdaptlyPost,
} from "../helpers/content-accounts.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import {
  type AdaptlyPostEvent,
  type FakeAdaptlyPost,
  signAdaptlyPostEvent,
} from "../helpers/fake-adaptlypost.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sessionClient } from "../helpers/session-client.js";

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
const { checkContentAccounts } =
  await import("../../src/engine/content-accounts/check-accounts.js");
const { finishRemovedContentAccounts } =
  await import("../../src/engine/content-accounts/removed-accounts.js");

const { accounts, connect, disconnect, link, restore } = contentAccountsClient(
  sessionClient(app, mockGetSession),
);

let adaptlyPost: FakeAdaptlyPost;
let organization: OrganizationRoster;

function later(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function deliver(event: AdaptlyPostEvent): Promise<number> {
  return (await deliverAdaptlyPostEvent(app, event)).status;
}

async function runJobs(): Promise<unknown[]> {
  return deliverJobs(sentJobs.splice(0));
}

async function listed() {
  return accounts(organization.member, organization);
}

function lists(): number {
  return adaptlyPost.requests.filter(({ method }) => method === "GET").length;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  sentJobs.length = 0;
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  await prisma.contentAccount.deleteMany();
  adaptlyPost = setUpAdaptlyPost();
  organization = await seedPaidOrganization();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("POST /api/webhooks/adaptlypost (integration)", () => {
  it("marks an account signed out once AdaptlyPost says so when it is asked", async () => {
    const { accountId, id } = await connect(adaptlyPost, organization.member, organization);
    later(time.ONE_MINUTE);
    const event = adaptlyPost.signOut(accountId);

    await expect(deliver(event)).resolves.toBe(httpStatus.OK);
    expect(sentJobs).toEqual([{ type: "content.account", accountId: id }]);
    await expect(listed()).resolves.toMatchObject([{ status: "active" }]);
    await runJobs();

    await expect(listed()).resolves.toMatchObject([{ id, status: "signed_out" }]);
  });

  it("does no harm when the same event comes twice, or after a new login", async () => {
    const { accountId } = await connect(adaptlyPost, organization.member, organization);
    later(time.ONE_MINUTE);
    const event = adaptlyPost.signOut(accountId);
    await deliver(event);
    await deliver(event);
    await runJobs();
    adaptlyPost.logIn(await link(organization.member, organization, "linkedin"));
    later(time.ONE_MINUTE);

    await expect(deliver(event)).resolves.toBe(httpStatus.OK);
    await runJobs();

    await expect(listed()).resolves.toMatchObject([{ status: "active" }]);
  });

  it("queues nothing for an account nobody has, or for another event", async () => {
    const { accountId } = await connect(adaptlyPost, organization.member, organization);
    const strangers = adaptlyPost.addAccount("LINKEDIN", { username: "grace" });

    await expect(deliver(adaptlyPost.signOut(strangers.id))).resolves.toBe(httpStatus.OK);
    await expect(
      deliver(adaptlyPost.event("webhook.test", { account: { id: accountId } })),
    ).resolves.toBe(httpStatus.OK);

    expect(sentJobs).toEqual([]);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it.each([
    { name: "no signature", change: () => ({ signature: "" }) },
    {
      name: "another secret",
      change: ({ body }: AdaptlyPostEvent) => signAdaptlyPostEvent(body, "other"),
    },
    { name: "another timestamp", change: () => ({ timestamp: "1798459201" }) },
    {
      name: "another body",
      change: ({ body }: AdaptlyPostEvent) => ({ body: `${body} ` }),
    },
    {
      name: "a bare hash",
      change: ({ signature }: AdaptlyPostEvent) => ({
        signature: signature.slice("sha256=".length),
      }),
    },
  ])("refuses an event with $name with 400", async ({ change }) => {
    const { accountId } = await connect(adaptlyPost, organization.member, organization);
    const event = adaptlyPost.signOut(accountId);

    await expect(deliver({ ...event, ...change(event) })).resolves.toBe(httpStatus.BAD_REQUEST);
    expect(sentJobs).toEqual([]);
  });

  it("refuses an event without the headers, and every event without a secret", async () => {
    const event = adaptlyPost.event("webhook.test", {});
    const bare = await app.request("/api/webhooks/adaptlypost", {
      method: "POST",
      body: event.body,
    });
    const untimed = await app.request("/api/webhooks/adaptlypost", {
      method: "POST",
      headers: { "x-adaptly-signature": event.signature },
      body: event.body,
    });
    expect([bare.status, untimed.status]).toEqual([httpStatus.BAD_REQUEST, httpStatus.BAD_REQUEST]);

    env.ADAPTLYPOST_WEBHOOK_SECRET = undefined;
    await expect(deliver(event)).resolves.toBe(httpStatus.BAD_REQUEST);
  });

  it.each([
    { name: "that isn't JSON", body: "secret", event: "unknown" },
    {
      name: "without an account",
      body: `{"event":"account.unauthorized","data":{}}`,
      event: "account.unauthorized",
    },
  ])("answers 400 to a signed event $name, and reports its name alone", async ({ body, event }) => {
    await expect(deliver(signAdaptlyPostEvent(body, ADAPTLYPOST_SECRET))).resolves.toBe(
      httpStatus.BAD_REQUEST,
    );

    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "An AdaptlyPost event can't be read",
      "error",
      { extra: { event } },
    );
  });

  it("lets AdaptlyPost send an event again that couldn't be queued", async () => {
    const { accountId } = await connect(adaptlyPost, organization.member, organization);
    const event = adaptlyPost.signOut(accountId);
    failNextSend(new Error("Queue unavailable"));

    await expect(deliver(event)).resolves.toBe(httpStatus.INTERNAL_SERVER_ERROR);
    await expect(deliver(event)).resolves.toBe(httpStatus.OK);
    expect(sentJobs).toHaveLength(1);
  });

  it("refuses a body over 256 KB", async () => {
    const event = adaptlyPost.event("webhook.test", { text: "a".repeat(256 * 1024) });

    await expect(deliver(event)).resolves.toBe(httpStatus.CONTENT_TOO_LARGE);
  });
});

describe("a look at one account (integration)", () => {
  it("is tried again when AdaptlyPost doesn't answer", async () => {
    const { accountId } = await connect(adaptlyPost, organization.member, organization);
    later(time.ONE_MINUTE);
    await deliver(adaptlyPost.signOut(accountId));
    const jobs = [...sentJobs];
    adaptlyPost.refuseNext("GET social-accounts");

    await expect(runJobs()).resolves.toEqual([{ retryAfterSeconds: 30 }]);
    sentJobs.push(...jobs);
    await runJobs();

    await expect(listed()).resolves.toMatchObject([{ status: "signed_out" }]);
  });

  it("asks nothing about an account that was disconnected", async () => {
    const { accountId, id } = await connect(adaptlyPost, organization.member, organization);
    await deliver(adaptlyPost.signOut(accountId));
    await disconnect(organization.member, organization, id);
    const before = lists();

    await runJobs();

    expect(lists()).toBe(before);
  });

  it("follows Undo, for a sign-out that came while the account was disconnected", async () => {
    const { accountId, id } = await connect(adaptlyPost, organization.member, organization);
    later(time.ONE_MINUTE);
    await disconnect(organization.member, organization, id);
    await deliver(adaptlyPost.signOut(accountId));
    await runJobs();

    await expect(restore(organization.member, organization, id)).resolves.toBe(httpStatus.OK);
    await expect(restore(organization.member, organization, id)).resolves.toBe(httpStatus.OK);
    expect(sentJobs).toEqual([{ type: "content.account", accountId: id }]);
    later(time.ONE_SECOND);
    await runJobs();

    await expect(listed()).resolves.toMatchObject([{ id, status: "signed_out" }]);
  });

  it("never fails an Undo because it couldn't be queued", async () => {
    const { id } = await connect(adaptlyPost, organization.member, organization);
    await disconnect(organization.member, organization, id);
    const failure = new Error("Queue unavailable");
    failNextSend(failure);

    await expect(restore(organization.member, organization, id)).resolves.toBe(httpStatus.OK);
    await settleBackgroundWork();

    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(failure, {
      extra: { phase: "content_account_look" },
    });
  });

  it("never overwrites a login that finished while AdaptlyPost was answering", async () => {
    const { accountId, id } = await connect(adaptlyPost, organization.member, organization);
    later(time.ONE_MINUTE);
    await deliver(adaptlyPost.signOut(accountId));
    adaptlyPost.answerNext("GET social-accounts", async (next) => {
      await next();
      await prisma.contentAccount.updateMany({
        where: { id },
        data: { status: "active", updatedAt: new Date() },
      });
      return undefined;
    });

    await runJobs();

    await expect(listed()).resolves.toMatchObject([{ status: "active" }]);
  });
});

describe("the morning check of all accounts (integration)", () => {
  it("corrects every account from one list, for events that never came", async () => {
    const linkedin = await connect(adaptlyPost, organization.member, organization);
    const x = await connect(adaptlyPost, organization.member, organization, "x");
    const other = await seedPaidOrganization();
    const renamed = await connect(adaptlyPost, other.member, other, "x", { username: "old_name" });
    later(time.ONE_DAY);
    adaptlyPost.signOut(linkedin.accountId);
    adaptlyPost.accounts.delete(x.accountId);
    Object.assign(adaptlyPost.accounts.get(renamed.accountId) ?? {}, { username: "new_name" });
    const before = lists();

    await checkContentAccounts();

    expect(lists()).toBe(before + 1);
    await expect(listed()).resolves.toEqual([
      { id: linkedin.id, name: "Ada Lovelace", network: "linkedin", status: "signed_out" },
    ]);
    await expect(accounts(other.member, other)).resolves.toEqual([
      { id: renamed.id, name: "@new_name", network: "x", status: "active" },
    ]);
    await expect(restore(organization.member, organization, x.id)).resolves.toBe(
      httpStatus.CONFLICT,
    );
    await finishRemovedContentAccounts();
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each([true, false, undefined])(
    "learns whether an account from before is a company page: %s",
    async (supportsLinkedInFollowerSearch) => {
      const { accountId, id } = await connect(adaptlyPost, organization.member, organization);
      const isCompanyPage = supportsLinkedInFollowerSearch ?? null;
      await prisma.contentAccount.updateMany({ data: { isCompanyPage: null } });
      Object.assign(adaptlyPost.accounts.get(accountId) ?? {}, { supportsLinkedInFollowerSearch });
      later(time.ONE_DAY);

      await checkContentAccounts();

      await expect(
        prisma.contentAccount.findUniqueOrThrow({ where: { id } }),
      ).resolves.toMatchObject({ isCompanyPage, name: "Ada Lovelace", status: "active" });
    },
  );

  it("forgets which accounts there were when a login from before began", async () => {
    adaptlyPost.addAccount("LINKEDIN", { username: "grace" });
    const known = async () =>
      (await prisma.contentAccount.findMany()).map(({ knownAccountIds }) => knownAccountIds);
    await link(organization.member, organization, "linkedin");
    await checkContentAccounts();
    await expect(known()).resolves.toEqual([[expect.any(String)]]);

    later(3 * time.ONE_HOUR);
    await checkContentAccounts();
    await expect(known()).resolves.toEqual([[]]);
  });

  it("keeps an account that was signed in again after the list was read", async () => {
    await connect(adaptlyPost, organization.member, organization);
    later(time.ONE_DAY);
    adaptlyPost.answerNext("GET social-accounts", async () => {
      await prisma.contentAccount.updateMany({ data: { updatedAt: new Date() } });
      return Response.json({ accounts: [] });
    });

    await checkContentAccounts();

    await expect(listed()).resolves.toMatchObject([{ network: "linkedin" }]);
  });

  it("asks AdaptlyPost nothing while nobody has an account", async () => {
    await checkContentAccounts();

    expect(adaptlyPost.requests).toEqual([]);
  });

  it("deletes logins that ended a day ago, and keeps connected accounts", async () => {
    const { id } = await connect(adaptlyPost, organization.member, organization);
    await link(organization.member, organization, "x");
    later(time.ONE_DAY + 1);
    await link(organization.member, organization, "x");

    await checkContentAccounts();

    const rows = await prisma.contentAccount.findMany({ orderBy: { attemptedAt: "asc" } });
    expect(rows).toMatchObject([{ id }, { attemptedAt: new Date(), network: "x" }]);
  });
});
