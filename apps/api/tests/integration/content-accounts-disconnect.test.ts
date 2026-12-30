import { httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { contentAccountsClient, setUpAdaptlyPost } from "../helpers/content-accounts.js";
import type { FakeAdaptlyPost } from "../helpers/fake-adaptlypost.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedBetaOrganization,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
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
}));

const { app } = await import("../../src/app.js");
const { prisma } = await import("@huglead/db");
const { finishRemovedContentAccounts } =
  await import("../../src/engine/content-accounts/removed-accounts.js");

const web = sessionClient(app, mockGetSession);
const { accounts, confirm, connect, disconnect, link, restore, start } = contentAccountsClient(web);

let adaptlyPost: FakeAdaptlyPost;
let organization: OrganizationRoster;
let member: SessionTestUser;

function later(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function releaseAfter(ms: number): Promise<void> {
  later(ms);
  await finishRemovedContentAccounts();
}

function atAdaptlyPost(): string[] {
  return [...adaptlyPost.accounts.keys()];
}

async function connectedIds(user = member, to = organization): Promise<string[]> {
  return (await accounts(user, to)).map(({ id }) => id);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  mockReportError.mockClear();
  await prisma.contentAccount.deleteMany();
  adaptlyPost = setUpAdaptlyPost();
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
  it("takes it away at once, for every member, and can be done by any of them", async () => {
    const { accountId, id } = await connect(adaptlyPost, member, organization);
    const x = await connect(adaptlyPost, member, organization, "x");

    await expect(disconnect(organization.admin, organization, id)).resolves.toBe(httpStatus.OK);
    await expect(disconnect(member, organization, id)).resolves.toBe(httpStatus.OK);

    await expect(connectedIds()).resolves.toEqual([x.id]);
    expect(atAdaptlyPost()).toEqual([accountId, x.accountId]);
  });

  it("can be undone for two minutes", async () => {
    const { accountId, id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);
    await releaseAfter(time.ONE_MINUTE);

    await expect(restore(member, organization, id)).resolves.toBe(httpStatus.OK);
    await expect(restore(member, organization, id)).resolves.toBe(httpStatus.OK);

    await expect(accounts(member, organization)).resolves.toEqual([
      { id, name: "Ada Lovelace", network: "linkedin", status: "active" },
    ]);
    await releaseAfter(time.ONE_DAY);
    expect(atAdaptlyPost()).toEqual([accountId]);
    await expect(connectedIds()).resolves.toEqual([id]);
  });

  it("deletes the account at AdaptlyPost after two minutes, and then it can't be undone", async () => {
    const { id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);

    await releaseAfter(time.TWO_MINUTES);

    expect(atAdaptlyPost()).toEqual([]);
    await expect(restore(member, organization, id)).resolves.toBe(httpStatus.CONFLICT);
    await expect(prisma.contentAccount.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject(
      { adaptlyAccountId: null, name: null },
    );
  });

  it.each([
    { name: "fails", fail: () => adaptlyPost.refuseNext("DELETE social-accounts") },
    {
      name: "deletes it but the answer is lost",
      fail: () => adaptlyPost.loseNextAnswer("DELETE social-accounts"),
    },
  ])("is finished within ten minutes when AdaptlyPost $name the first time", async ({ fail }) => {
    const { id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);
    fail();

    await releaseAfter(time.FIVE_MINUTES);

    expect(atAdaptlyPost()).toEqual([]);
    await expect(
      prisma.contentAccount.count({ where: { adaptlyAccountId: { not: null } } }),
    ).resolves.toBe(0);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { accountId: id, phase: "content_account_delete" },
    });
  });

  it("is tried again on every pass while AdaptlyPost is down, and stays disconnected", async () => {
    const { id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);
    adaptlyPost.refuseNext("DELETE social-accounts");
    adaptlyPost.refuseNext("DELETE social-accounts");
    await releaseAfter(time.FIVE_MINUTES);
    expect(atAdaptlyPost()).toHaveLength(1);
    await expect(restore(member, organization, id)).resolves.toBe(httpStatus.CONFLICT);
    await expect(connectedIds()).resolves.toEqual([]);

    await releaseAfter(time.FIVE_MINUTES);

    expect(atAdaptlyPost()).toEqual([]);
  });

  it("ends either connected here and kept there, or gone in both, when Undo meets the release", async () => {
    const { accountId, id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);
    later(time.TWO_MINUTES);

    const [undone] = await Promise.all([
      restore(member, organization, id),
      finishRemovedContentAccounts(),
    ]);

    const isBack = undone === httpStatus.OK;
    await expect(connectedIds()).resolves.toEqual(isBack ? [id] : []);
    expect(atAdaptlyPost()).toEqual(isBack ? [accountId] : []);
  });

  it("can't be undone while the release is deleting the account", async () => {
    const { id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);
    adaptlyPost.answerNext("DELETE social-accounts", async (next) => {
      await expect(restore(member, organization, id)).resolves.toBe(httpStatus.CONFLICT);
      await next();
      return undefined;
    });

    await releaseAfter(time.TWO_MINUTES);

    await expect(connectedIds()).resolves.toEqual([]);
    expect(atAdaptlyPost()).toEqual([]);
  });

  it("works through more accounts than fit in one go, past one that fails twice", async () => {
    const removedAt = new Date();
    const ids = Array.from({ length: 23 }, () => adaptlyPost.addAccount("LINKEDIN").id);
    await prisma.contentAccount.createMany({
      data: ids.map((adaptlyAccountId) => ({
        adaptlyAccountId,
        attemptedAt: removedAt,
        knownAccountIds: [],
        linkToken: "token",
        network: "linkedin",
        removedAt,
        state: adaptlyAccountId,
      })),
    });
    adaptlyPost.refuseNext("DELETE social-accounts");

    await releaseAfter(time.TWO_MINUTES);

    expect(atAdaptlyPost()).toEqual([]);
  });

  it("removes the old account before the next login, so the same one can come back at once", async () => {
    const { accountId, id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);

    const again = await connect(adaptlyPost, member, organization);

    expect(again.accountId).not.toBe(accountId);
    expect(atAdaptlyPost()).toEqual([again.accountId]);
    await expect(restore(member, organization, id)).resolves.toBe(httpStatus.CONFLICT);
    await expect(connectedIds()).resolves.toEqual([again.id]);
  });

  it("doesn't start a login while the old account can't be removed", async () => {
    const { id } = await connect(adaptlyPost, member, organization);
    await disconnect(member, organization, id);
    adaptlyPost.refuseNext("DELETE social-accounts");

    expect((await start(member, organization, "linkedin")).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
  });

  it("can't be undone once another account took its place", async () => {
    const old = await connect(adaptlyPost, member, organization);
    adaptlyPost.signOut(old.accountId);
    await prisma.contentAccount.updateMany({ data: { status: "signed_out" } });
    const pending = await link(member, organization, "linkedin");
    await disconnect(member, organization, old.id);
    const login = adaptlyPost.logIn(pending, { displayName: "Grace Hopper", username: "grace" });
    expect((await confirm(member, organization, login)).status).toBe(httpStatus.OK);

    await expect(restore(member, organization, old.id)).resolves.toBe(httpStatus.CONFLICT);

    await expect(accounts(member, organization)).resolves.toMatchObject([{ name: "Grace Hopper" }]);
  });

  it("answers 404 for another organization's account, and changes nothing", async () => {
    const other = await seedPaidOrganization();
    const { id } = await connect(adaptlyPost, member, organization);
    const removed = await connect(adaptlyPost, member, organization, "x");
    await disconnect(member, organization, removed.id);

    const answers = [
      await disconnect(other.owner, other, id),
      await disconnect(other.owner, organization, id),
      await disconnect(member, organization, randomUUID()),
      await restore(other.owner, other, removed.id),
      await restore(other.owner, organization, removed.id),
      await restore(member, organization, randomUUID()),
    ];

    expect(new Set(answers)).toEqual(new Set([httpStatus.NOT_FOUND]));
    await expect(connectedIds()).resolves.toEqual([id]);
    await expect(connectedIds(other.owner, other)).resolves.toEqual([]);
  });

  it("knows no account behind a login that isn't finished", async () => {
    await link(member, organization, "linkedin");
    const { id } = await prisma.contentAccount.findFirstOrThrow();

    await expect(disconnect(member, organization, id)).resolves.toBe(httpStatus.NOT_FOUND);
    await expect(restore(member, organization, id)).resolves.toBe(httpStatus.NOT_FOUND);
  });
});

describe("an account whose person or organization goes (integration)", () => {
  const path = () => `/organizations/${organization.organizationId}`;

  it.each([
    { name: "leaves", go: async () => web(member, "POST", `${path()}/leave`) },
    {
      name: "is removed",
      go: async () => web(organization.owner, "DELETE", `${path()}/members/${member.id}`),
    },
  ])("is disconnected and deleted when the person $name", async ({ go }) => {
    const theirs = await connect(adaptlyPost, member, organization);
    const kept = await connect(adaptlyPost, organization.owner, organization, "x");

    expect((await go()).status).toBe(httpStatus.OK);

    await expect(connectedIds(organization.owner)).resolves.toEqual([kept.id]);
    await expect(restore(organization.owner, organization, theirs.id)).resolves.toBe(
      httpStatus.CONFLICT,
    );
    await releaseAfter(time.TWO_MINUTES);
    expect(atAdaptlyPost()).toEqual([kept.accountId]);
  });

  it("is disconnected and deleted with every other one of a deleted organization", async () => {
    organization = await seedBetaOrganization();
    const other = await seedPaidOrganization();
    await prisma.organizationMember.create({
      data: { organizationId: other.organizationId, role: "member", userId: organization.owner.id },
    });
    await connect(adaptlyPost, organization.member, organization);
    await connect(adaptlyPost, organization.owner, organization, "x");
    const kept = await connect(adaptlyPost, organization.owner, other, "linkedin", {
      username: "grace",
    });

    expect((await web(organization.owner, "DELETE", path())).status).toBe(httpStatus.OK);

    const { organizationId } = organization;
    await expect(
      prisma.contentAccount.count({ where: { connectedAt: { not: null }, organizationId } }),
    ).resolves.toBe(0);
    await releaseAfter(time.TWO_MINUTES);
    expect(atAdaptlyPost()).toEqual([kept.accountId]);
    await expect(connectedIds(organization.owner, other)).resolves.toEqual([kept.id]);
  });

  it("is released all the same when the person is gone in any other way", async () => {
    await connect(adaptlyPost, member, organization);
    await prisma.organizationMember.deleteMany({ where: { userId: member.id } });

    await releaseAfter(time.FIVE_MINUTES);
    await expect(connectedIds(organization.owner)).resolves.toEqual([]);

    await releaseAfter(time.FIVE_MINUTES);
    expect(atAdaptlyPost()).toEqual([]);
  });
});
