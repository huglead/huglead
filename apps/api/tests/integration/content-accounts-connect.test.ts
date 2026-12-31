import { ContentNetwork } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import {
  ADAPTLYPOST_URL,
  contentAccountsClient,
  returnedFrom,
  setUpAdaptlyPost,
} from "../helpers/content-accounts.js";
import { failNextObjectCall, serveDurableObjects } from "../helpers/durable-objects.js";
import type { AdaptlyPostLogin, FakeAdaptlyPost } from "../helpers/fake-adaptlypost.js";
import { routeAddress } from "../helpers/fetch-routes.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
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
const { contentAccountService } = await import("../../src/services/index.js");

const web = sessionClient(app, mockGetSession);
const { accounts, confirm, connect, disconnect, link, start } = contentAccountsClient(web);

const REFUSED = {
  status: httpStatus.CONFLICT,
  body: { success: false, message: errors.CONFLICT },
};
const AGAIN = {
  status: httpStatus.CONFLICT,
  body: { success: false, message: errors.CONNECT_AGAIN },
};

let adaptlyPost: FakeAdaptlyPost;
let organization: OrganizationRoster;
let other: OrganizationRoster;
let member: SessionTestUser;

async function answerTo(
  login: Pick<AdaptlyPostLogin, "returnUrl">,
  user = member,
  to = organization,
) {
  const response = await confirm(user, to, login);
  return { status: response.status, body: await response.json() };
}

async function logIn(user = member, to = organization, network: ContentNetwork = "linkedin") {
  return adaptlyPost.logIn(await link(user, to, network));
}

interface Return {
  login: AdaptlyPostLogin;
  to?: OrganizationRoster;
  user?: SessionTestUser;
}

async function confirmAtOnce(...returns: readonly Return[]): Promise<string[]> {
  const settled = await Promise.allSettled(
    returns.map(async ({ login, to = organization, user = member }) =>
      contentAccountService.confirm({
        ...returnedFrom(login.returnUrl),
        organizationId: to.organizationId,
        userId: user.id,
      }),
    ),
  );

  return settled.map((one) =>
    one.status === "fulfilled" ? "connected" : Object(one.reason).message,
  );
}

async function names(to = organization): Promise<Array<string | null>> {
  return (await accounts(to.owner, to)).map(({ name }) => name);
}

function atAdaptlyPost(): string[] {
  return [...adaptlyPost.accounts.keys()];
}

function returning(login: AdaptlyPostLogin, change: { accountId?: string; state?: string }) {
  const url = new URL(login.returnUrl);

  for (const [name, value] of Object.entries(change)) {
    url.searchParams.set(name, value);
  }

  return { returnUrl: url.href };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  await prisma.contentAccount.deleteMany();
  adaptlyPost = setUpAdaptlyPost();
  [organization, other] = await Promise.all([seedPaidOrganization(), seedPaidOrganization()]);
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

describe("starting a connection (integration)", () => {
  it.each([
    { network: ContentNetwork.linkedin, platform: "LINKEDIN" },
    { network: ContentNetwork.x, platform: "TWITTER" },
  ])("asks for a private login on $platform for one account", async ({ network, platform }) => {
    const response = await start(member, organization, network);

    const [[token, asked] = []] = [...adaptlyPost.links];
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: { link: `https://auth.adaptlypost.com/auth/connect/${token ?? ""}/${platform}/start` },
    });
    const attempt = await prisma.contentAccount.findFirstOrThrow();
    expect(asked).toEqual({
      allowedPlatforms: [platform],
      connected: 0,
      expiresAt: "2026-12-28T13:05:00.000Z",
      maxAccounts: 1,
      name: attempt.id,
      returnUrl: `${env.APP_URL}/roster-${organization.organizationId}/free-content?state=${attempt.state}`,
      visibility: "PRIVATE",
    });
  });

  it("refuses a network Huglead doesn't post to", async () => {
    const path = `/organizations/${organization.organizationId}/content/accounts`;

    expect((await web(member, "POST", path, { network: "youtube" })).status).toBe(
      httpStatus.BAD_REQUEST,
    );
    expect(adaptlyPost.requests).toEqual([]);
  });

  it("brings the story back with the member", async () => {
    const storyId = randomUUID();
    const path = `/organizations/${organization.organizationId}/content/accounts`;

    await web(member, "POST", path, { network: "x", storyId });

    const [asked] = [...adaptlyPost.links.values()];
    expect(new URL(asked?.returnUrl ?? "").searchParams.get("story")).toBe(storyId);
  });

  it("sends no name and no email of a person, and no name of the organization", async () => {
    await connect(adaptlyPost, member, organization);

    const sent = await Promise.all(
      adaptlyPost.requests.map(async (request) => `${request.url} ${await request.text()}`),
    );
    expect(sent.length).toBeGreaterThan(3);
    expect(sent.join("\n")).not.toMatch(/Roster User|Roster Organization|@|Session Integration/);
  });

  it("refuses a second account on a network, and offers the others", async () => {
    await connect(adaptlyPost, member, organization);

    expect((await start(organization.owner, organization, "linkedin")).status).toBe(
      httpStatus.CONFLICT,
    );
    expect((await start(member, organization, "x")).status).toBe(httpStatus.OK);
  });

  it.each(["ADAPTLYPOST_API_KEY", "ADAPTLYPOST_WEBHOOK_SECRET"] as const)(
    "is unavailable without %s",
    async (name) => {
      env[name] = undefined;

      expect((await start(member, organization, "linkedin")).status).toBe(
        httpStatus.SERVICE_UNAVAILABLE,
      );
      expect(adaptlyPost.requests).toEqual([]);
      const { organizationId } = organization;
      const content = await web(member, "GET", `/organizations/${organizationId}/content`);
      await expect(content.json()).resolves.toMatchObject({
        data: { accounts: [], connecting: "unavailable" },
      });
    },
  );

  it.each([
    { name: "the list", operation: "GET social-accounts" },
    { name: "the login link", operation: "POST connect-links" },
  ] as const)("is unavailable when AdaptlyPost fails on $name", async ({ operation }) => {
    adaptlyPost.refuseNext(operation);

    expect((await start(member, organization, "linkedin")).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
    await expect(prisma.contentAccount.count()).resolves.toBe(0);
  });

  it("is unavailable when the answer to the login link is lost, and works the next time", async () => {
    adaptlyPost.loseNextAnswer("POST connect-links");

    expect((await start(member, organization, "linkedin")).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
    expect((await start(member, organization, "linkedin")).status).toBe(httpStatus.OK);
  });

  it.each([
    { name: "another site", startUrls: [{ platform: "LINKEDIN", url: "https://evil.example/a" }] },
    {
      name: "a site that only looks like AdaptlyPost's",
      startUrls: [{ platform: "LINKEDIN", url: "https://auth.adaptlypost.com.evil.example/a" }],
    },
    {
      name: "a page without encryption",
      startUrls: [{ platform: "LINKEDIN", url: "http://auth.adaptlypost.com/a" }],
    },
    {
      name: "another network",
      startUrls: [{ platform: "TWITTER", url: "https://auth.adaptlypost.com/a" }],
    },
    { name: "nowhere", startUrls: [] },
  ])("never sends the member to $name", async ({ startUrls }) => {
    routeAddress(`${ADAPTLYPOST_URL}/connect-links`, async () =>
      Response.json({ startUrls, token: "token-1" }),
    );

    expect((await start(member, organization, "linkedin")).status).toBe(
      httpStatus.SERVICE_UNAVAILABLE,
    );
  });

  it("needs a plan, and a member of the organization", async () => {
    expect((await start(other.member, organization, "linkedin")).status).toBe(httpStatus.NOT_FOUND);
    await endPlan(organization);
    expect((await start(member, organization, "linkedin")).status).toBe(
      httpStatus.PAYMENT_REQUIRED,
    );
  });
});

describe("AdaptlyPost filling up (integration)", () => {
  beforeEach(serveDurableObjects);

  async function startWith(accountCount: number, to = organization): Promise<void> {
    while (adaptlyPost.accounts.size < accountCount) {
      adaptlyPost.addAccount(adaptlyPost.accounts.size % 2 === 0 ? "LINKEDIN" : "TWITTER");
    }

    expect((await start(to.member, to, "linkedin")).status).toBe(httpStatus.OK);
    await settleBackgroundWork();
  }

  it("is reported from 15 accounts on, once a day and with nothing but their number", async () => {
    await startWith(14);
    expect(mockReportMessage).not.toHaveBeenCalled();

    await startWith(15);
    await startWith(16, other);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { accounts: 15 },
    });

    vi.setSystemTime(Date.now() + time.ONE_DAY);
    await startWith(16);
    expect(mockReportMessage).toHaveBeenCalledTimes(2);
  });

  it("keeps nobody from connecting when it can't be reported", async () => {
    failNextObjectCall({ action: "claim", name: "content:many-accounts" });
    await startWith(15);

    expect(mockReportMessage).not.toHaveBeenCalled();
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { phase: "content_many_accounts" },
    });
  });
});

describe("coming back from the login (integration)", () => {
  it("connects the account for the whole organization, and revokes the link", async () => {
    await expect(answerTo(await logIn())).resolves.toEqual({
      status: httpStatus.OK,
      body: { success: true },
    });

    await expect(accounts(organization.admin, organization)).resolves.toEqual([
      { id: expect.any(String), name: "Ada Lovelace", network: "linkedin", status: "active" },
    ]);
    expect(adaptlyPost.links.size).toBe(0);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("names an account on X by its handle", async () => {
    await connect(adaptlyPost, member, organization, "x", { username: "ada_example" });

    await expect(names()).resolves.toEqual(["@ada_example"]);
  });

  it("connects all the same when the link can't be revoked, and reports that", async () => {
    adaptlyPost.refuseNext("DELETE connect-links");

    await expect(answerTo(await logIn())).resolves.toMatchObject({ status: httpStatus.OK });

    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { phase: "content_login_link_revoke" },
    });
  });

  it("gives the same answer to the same return sent twice, one after the other or at once", async () => {
    const login = await logIn();

    const answers = await Promise.all([answerTo(login), answerTo(login)]);
    answers.push(await answerTo(login));

    expect(answers.map(({ status }) => status)).toEqual([
      httpStatus.OK,
      httpStatus.OK,
      httpStatus.OK,
    ]);
    await expect(names()).resolves.toEqual(["Ada Lovelace"]);
  });

  it("can be sent again after AdaptlyPost didn't answer", async () => {
    const login = await logIn();
    adaptlyPost.loseNextAnswer("GET social-accounts");

    await expect(answerTo(login)).resolves.toMatchObject({
      status: httpStatus.SERVICE_UNAVAILABLE,
    });
    await expect(names()).resolves.toEqual([]);

    await expect(answerTo(login)).resolves.toMatchObject({ status: httpStatus.OK });
  });

  it.each([
    {
      name: "made up",
      return: (login: AdaptlyPostLogin) => returning(login, { state: "made-up" }),
    },
    { name: "sent by a colleague", user: () => organization.owner },
    { name: "sent to another organization", to: () => other, user: () => other.owner },
  ])("refuses a state that was $name", async ({ return: change, to, user }) => {
    const login = await logIn();

    await expect(answerTo(change?.(login) ?? login, user?.(), to?.())).resolves.toMatchObject({
      status: httpStatus.NOT_FOUND,
    });
    await expect(names()).resolves.toEqual([]);
    await expect(names(other)).resolves.toEqual([]);
  });

  it("refuses a return that took over an hour", async () => {
    const login = await logIn();

    vi.setSystemTime(Date.now() + time.ONE_HOUR);

    await expect(answerTo(login)).resolves.toEqual(REFUSED);
    await expect(names()).resolves.toEqual([]);
  });

  it("refuses a state that was used for another account", async () => {
    const login = await logIn();
    await answerTo(login);
    const another = adaptlyPost.addAccount("LINKEDIN", { username: "grace" });

    await expect(answerTo(returning(login, { accountId: another.id }))).resolves.toEqual(REFUSED);
    await expect(names()).resolves.toEqual(["Ada Lovelace"]);
  });

  it.each([
    { name: "refused", body: errors.CONFLICT, given: () => randomUUID() },
    {
      name: "asked to try again",
      body: errors.CONNECT_AGAIN,
      given: ({ accountId }: AdaptlyPostLogin) => accountId,
    },
  ])("asks AdaptlyPost nothing more about a state that was $name", async ({ body, given }) => {
    const left = await logIn(organization.owner);
    const login = await logIn();
    const first = returning(login, { accountId: given(left) });
    const answer = { status: httpStatus.CONFLICT, body: { success: false, message: body } };
    await expect(answerTo(first)).resolves.toEqual(answer);
    const strangers = adaptlyPost.addAccount("LINKEDIN", { username: "grace" });
    const asked = adaptlyPost.requests.length;

    await expect(answerTo(returning(login, { accountId: strangers.id }))).resolves.toEqual(REFUSED);
    await expect(answerTo(first)).resolves.toEqual(answer);

    expect(adaptlyPost.requests).toHaveLength(asked);
    await expect(names()).resolves.toEqual([]);
    expect(atAdaptlyPost()).toContain(strangers.id);
  });

  it("looks up one account for a state, however many are sent at once", async () => {
    const login = await logIn();
    const strangers = adaptlyPost.addAccount("LINKEDIN", { username: "grace" });
    adaptlyPost.accounts.delete(login.accountId);
    const guesses = [randomUUID(), randomUUID(), randomUUID(), strangers.id];
    const asked = adaptlyPost.requests.length;

    const outcomes = await confirmAtOnce(
      ...guesses.map((accountId) => ({
        login: { ...login, returnUrl: returning(login, { accountId }).returnUrl },
      })),
    );
    await settleBackgroundWork();

    const lists = adaptlyPost.requests.slice(asked).filter(({ method }) => method === "GET");
    expect(lists).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === errors.CONFLICT).length).toBeGreaterThan(2);
  });

  it("keeps a state for its first account while AdaptlyPost is down", async () => {
    const login = await logIn();
    const strangers = adaptlyPost.addAccount("LINKEDIN", { username: "grace" });
    adaptlyPost.refuseNext("GET social-accounts");
    await expect(answerTo(login)).resolves.toMatchObject({
      status: httpStatus.SERVICE_UNAVAILABLE,
    });

    await expect(answerTo(returning(login, { accountId: strangers.id }))).resolves.toEqual(REFUSED);
    await expect(answerTo(login)).resolves.toMatchObject({ status: httpStatus.OK });

    await expect(names()).resolves.toEqual(["Ada Lovelace"]);
  });

  it("lets only one of two accounts have a state that is used twice at once", async () => {
    const login = await logIn();
    const another = adaptlyPost.addAccount("LINKEDIN", { username: "grace" });

    const answers = await Promise.all([
      answerTo(login),
      answerTo(returning(login, { accountId: another.id })),
    ]);

    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.OK,
      httpStatus.CONFLICT,
    ]);
    await expect(names()).resolves.toHaveLength(1);
  });

  it.each([
    { name: "isn't in the workspace", accountId: async () => randomUUID() },
    {
      name: "is on another network",
      accountId: async () => adaptlyPost.addAccount("TWITTER").id,
    },
    {
      name: "is signed out",
      accountId: async (login: AdaptlyPostLogin) => {
        adaptlyPost.signOut(login.accountId);
        return login.accountId;
      },
    },
    {
      name: "belongs to another organization",
      accountId: async (_: AdaptlyPostLogin, held: AdaptlyPostLogin) => held.accountId,
    },
  ])("reads the same and connects nothing when the account $name", async ({ accountId }) => {
    const held = await connect(adaptlyPost, other.member, other, "linkedin", { username: "grace" });
    const login = await logIn();
    const wanted = await accountId(login, held);

    await expect(answerTo(returning(login, { accountId: wanted }))).resolves.toEqual(REFUSED);

    await expect(names()).resolves.toEqual([]);
    await expect(accounts(other.member, other)).resolves.toMatchObject([
      { id: held.id, status: "active" },
    ]);
    expect(atAdaptlyPost()).toContain(held.accountId);
  });

  it("refuses a person who was removed from the organization while AdaptlyPost was answering", async () => {
    const login = await logIn();
    adaptlyPost.answerNext("GET social-accounts", async (next) => {
      await prisma.organizationMember.deleteMany({ where: { userId: member.id } });
      await next();
      return undefined;
    });

    await expect(answerTo(login)).resolves.toEqual(REFUSED);
    await expect(names()).resolves.toEqual([]);
  });

  it("never answers with an id of AdaptlyPost's", async () => {
    const login = await logIn();
    const { organizationId } = organization;
    const { id } = await prisma.contentAccount.findFirstOrThrow();
    const path = `/organizations/${organizationId}/content`;

    const texts = [
      await (await confirm(member, organization, login)).text(),
      await (await confirm(member, organization, login)).text(),
      await (await web(member, "GET", path)).text(),
      await (await web(member, "DELETE", `${path}/accounts/${id}`)).text(),
      await (await web(member, "POST", `${path}/accounts/${id}/restore`)).text(),
      await (await start(member, organization, "linkedin")).text(),
    ];

    expect(texts.join("\n")).not.toContain(login.accountId);
  });
});

describe("an account somebody left behind (integration)", () => {
  it("is removed on the next try, and the try after that works", async () => {
    const left = await logIn(other.member, other);
    const login = await logIn();
    expect(login.accountId).toBe(left.accountId);

    await expect(answerTo(login)).resolves.toEqual(AGAIN);
    expect(atAdaptlyPost()).toEqual([]);
    await expect(answerTo(login)).resolves.toEqual(AGAIN);

    await expect(answerTo(await logIn())).resolves.toMatchObject({ status: httpStatus.OK });
    await expect(names()).resolves.toEqual(["Ada Lovelace"]);
  });

  it("is removed by the next start when AdaptlyPost failed at first", async () => {
    await logIn(other.member, other);
    const login = await logIn();
    adaptlyPost.refuseNext("DELETE social-accounts");

    await expect(answerTo(login)).resolves.toEqual(AGAIN);
    expect(atAdaptlyPost()).toEqual([login.accountId]);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      extra: { accountId: expect.any(String), phase: "content_account_delete" },
    });

    await expect(answerTo(await logIn())).resolves.toMatchObject({ status: httpStatus.OK });
    expect(atAdaptlyPost()).not.toContain(login.accountId);
  });

  it("is given to nobody when two people come back with it at once", async () => {
    await logIn(other.member, other);
    const first = await logIn();
    const second = await logIn(organization.owner);

    await expect(
      confirmAtOnce({ login: first }, { login: second, user: organization.owner }),
    ).resolves.toEqual([errors.CONNECT_AGAIN, errors.CONNECT_AGAIN]);

    await expect(names()).resolves.toEqual([]);
    expect(atAdaptlyPost()).toEqual([]);
  });
});

describe("a list of accounts that is out of date (integration)", () => {
  it("never connects an account that was deleted after the list was read", async () => {
    const login = await logIn();
    const colleagues = await logIn(organization.owner);
    expect(colleagues.accountId).toBe(login.accountId);
    adaptlyPost.answerNext("GET social-accounts", async (next) => {
      await next();
      vi.setSystemTime(Date.now() + 1);
      await expect(confirmAtOnce({ login: colleagues, user: organization.owner })).resolves.toEqual(
        [errors.CONNECT_AGAIN],
      );
      return undefined;
    });

    await expect(confirmAtOnce({ login })).resolves.toEqual([errors.CONNECT_AGAIN]);

    expect(atAdaptlyPost()).toEqual([]);
    await expect(names()).resolves.toEqual([]);
  });
});

describe("an account two organizations want (integration)", () => {
  async function logInBoth() {
    const mine = await link(member, organization, "linkedin");
    const theirs = await link(other.member, other, "linkedin");
    return [adaptlyPost.logIn(mine), adaptlyPost.logIn(theirs)] as const;
  }

  async function expectNobodyHasIt(): Promise<void> {
    await expect(names()).resolves.toEqual([]);
    await expect(names(other)).resolves.toEqual([]);
    expect(atAdaptlyPost()).toEqual([]);
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      "Two organizations connected the same account to post from",
      "error",
      {
        extra: {
          accountId: expect.any(String),
          attemptId: expect.any(String),
          organizationIds: expect.arrayContaining([
            organization.organizationId,
            other.organizationId,
          ]),
        },
      },
    );
  }

  it("is taken from the first when the second comes back with it", async () => {
    const [mine, theirs] = await logInBoth();

    await expect(answerTo(mine)).resolves.toMatchObject({ status: httpStatus.OK });
    await expect(answerTo(theirs, other.member, other)).resolves.toEqual(REFUSED);

    await expectNobodyHasIt();
    await expect(answerTo(mine)).resolves.toEqual(AGAIN);
    await expect(answerTo(theirs, other.member, other)).resolves.toEqual(REFUSED);
  });

  it("goes to neither when both come back at once", async () => {
    const [mine, theirs] = await logInBoth();

    const outcomes = await confirmAtOnce(
      { login: mine },
      { login: theirs, to: other, user: other.member },
    );

    expect(outcomes).toContain(errors.CONFLICT);
    await expectNobodyHasIt();
  });

  it("stays with nobody and is tried again when AdaptlyPost doesn't delete it", async () => {
    const [mine, theirs] = await logInBoth();
    await answerTo(mine);
    adaptlyPost.refuseNext("DELETE social-accounts");

    await expect(answerTo(theirs, other.member, other)).resolves.toEqual(REFUSED);

    await expect(names()).resolves.toEqual([]);
    expect(atAdaptlyPost()).toEqual([mine.accountId]);
    expect((await start(member, organization, "linkedin")).status).toBe(httpStatus.OK);
    expect(atAdaptlyPost()).toEqual([]);
  });

  it("is taken from a stranger who sent its id first, once the person who logged in comes back", async () => {
    const strangers = await link(other.member, other, "linkedin");
    const [attempt] = await prisma.contentAccount.findMany();
    const mine = await logIn();
    const sentFirst = returning(mine, { state: attempt?.state });
    expect(adaptlyPost.canLogIn(strangers)).toBe(true);

    await expect(answerTo(sentFirst, other.member, other)).resolves.toMatchObject({
      status: httpStatus.OK,
    });
    await expect(names(other)).resolves.toEqual(["Ada Lovelace"]);

    await expect(answerTo(mine)).resolves.toEqual(REFUSED);
    await expectNobodyHasIt();
  });

  it("stays with the first when the second leaves the organization before the answer", async () => {
    const [mine, theirs] = await logInBoth();
    await answerTo(mine);
    adaptlyPost.answerNext("GET social-accounts", async (next) => {
      await prisma.organizationMember.deleteMany({ where: { userId: other.member.id } });
      await next();
      return undefined;
    });

    await expect(answerTo(theirs, other.member, other)).resolves.toEqual(REFUSED);

    await expect(names()).resolves.toEqual(["Ada Lovelace"]);
    expect(atAdaptlyPost()).toEqual([mine.accountId]);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it("stays with its owner when it was connected before the other one started", async () => {
    const { accountId, id } = await connect(adaptlyPost, member, organization);
    const theirs = await logIn(other.member, other);
    expect(theirs.accountId).toBe(accountId);

    await expect(answerTo(theirs, other.member, other)).resolves.toEqual(REFUSED);

    await expect(accounts(member, organization)).resolves.toMatchObject([{ id }]);
    await expect(names(other)).resolves.toEqual([]);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });
});

describe("whose account it is (integration)", () => {
  it.each([
    { kind: "a company page", stored: true, supportsLinkedInFollowerSearch: true },
    { kind: "a profile", stored: false, supportsLinkedInFollowerSearch: false },
    { kind: "not said", stored: null, supportsLinkedInFollowerSearch: undefined },
  ])("is kept when it is $kind, and again after a new login", async ({ stored, ...profile }) => {
    const { supportsLinkedInFollowerSearch } = profile;
    const other = supportsLinkedInFollowerSearch !== true;
    const account = { supportsLinkedInFollowerSearch: other };
    const { accountId, id } = await connect(adaptlyPost, member, organization, "linkedin", account);
    const kind = async () =>
      (await prisma.contentAccount.findUniqueOrThrow({ where: { id } })).isCompanyPage;
    await expect(kind()).resolves.toBe(other);

    Object.assign(adaptlyPost.accounts.get(accountId) ?? {}, { supportsLinkedInFollowerSearch });
    await prisma.contentAccount.updateMany({ where: { id }, data: { status: "signed_out" } });
    await expect(answerTo(await logIn())).resolves.toMatchObject({ status: httpStatus.OK });

    await expect(kind()).resolves.toBe(stored);
  });
});

describe("signing in again (integration)", () => {
  async function signedOut() {
    const connected = await connect(adaptlyPost, member, organization);
    adaptlyPost.signOut(connected.accountId);
    await prisma.contentAccount.updateMany({
      where: { id: connected.id },
      data: { status: "signed_out" },
    });
    return connected;
  }

  it("makes a signed out account active, and it is still the same account", async () => {
    const { accountId, id } = await signedOut();
    await expect(accounts(member, organization)).resolves.toMatchObject([{ status: "signed_out" }]);

    const login = await logIn(organization.owner);
    expect(login.accountId).toBe(accountId);
    const answers = await Promise.all([
      answerTo(login, organization.owner),
      answerTo(login, organization.owner),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([httpStatus.OK, httpStatus.OK]);
    await expect(accounts(member, organization)).resolves.toEqual([
      { id, name: "Ada Lovelace", network: "linkedin", status: "active" },
    ]);
  });

  it("replaces the account when it is a different one, and removes the old one", async () => {
    const old = await signedOut();

    const login = adaptlyPost.logIn(await link(member, organization, "linkedin"), {
      displayName: "Grace Hopper",
      username: "grace",
    });
    await expect(answerTo(login)).resolves.toMatchObject({ status: httpStatus.OK });

    await expect(names()).resolves.toEqual(["Grace Hopper"]);
    await expect(
      prisma.contentAccount.findUniqueOrThrow({ where: { id: old.id } }),
    ).resolves.toMatchObject({ connectedAt: null, removedAt: new Date() });
  });

  it("keeps one account when two colleagues connect different ones at once", async () => {
    const mine = adaptlyPost.logIn(await link(member, organization, "linkedin"), {
      username: "ada",
    });
    const theirs = adaptlyPost.logIn(await link(organization.owner, organization, "linkedin"), {
      username: "grace",
    });

    await expect(
      confirmAtOnce({ login: mine }, { login: theirs, user: organization.owner }),
    ).resolves.toContain("connected");

    await expect(names()).resolves.toHaveLength(1);
    const held = await prisma.contentAccount.findMany({
      where: { adaptlyAccountId: { not: null } },
    });
    expect(held.filter(({ connectedAt, removedAt }) => connectedAt === null && !removedAt)).toEqual(
      [],
    );
  });

  it("doesn't bring back an account that was disconnected during the login", async () => {
    const { id } = await signedOut();
    const login = await logIn();

    await disconnect(member, organization, id);

    await expect(answerTo(login)).resolves.toEqual(AGAIN);
    await expect(names()).resolves.toEqual([]);
  });

  it("ends disconnected when the member disconnects the account while signing in again", async () => {
    const { id } = await signedOut();
    const login = await logIn();

    await Promise.all([answerTo(login), disconnect(member, organization, id)]);

    await expect(names()).resolves.toEqual([]);
    await expect(answerTo(login)).resolves.toMatchObject({ status: httpStatus.CONFLICT });
    await expect(names()).resolves.toEqual([]);
  });
});
