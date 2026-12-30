import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { returnedFrom, setUpAdaptlyPost } from "../helpers/content-accounts.js";
import type { FakeAdaptlyPost } from "../helpers/fake-adaptlypost.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { prisma } = await import("@huglead/db");
const { contentAccountService } = await import("../../src/services/index.js");
const { finishRemovedContentAccounts } =
  await import("../../src/engine/content-accounts/removed-accounts.js");
const { checkContentAccounts } =
  await import("../../src/engine/content-accounts/check-accounts.js");

interface Start {
  at: number;
  link: string;
  organization: number;
  state: string;
}

interface Return extends Pick<Start, "at" | "organization" | "state"> {
  accountId: string;
}

interface World {
  returns: Return[];
  // The one exception to "only an organization whose member logged in to it": somebody whose own
  // login was already open sends the account's id before the person who logged in comes back.
  // AdaptlyPost can't say which login it was, so that person's return takes it from both.
  sentFirst: Return[];
  starts: Start[];
  steps: number;
}

type Step = (world: World, first: number, second: number) => Promise<void>;

const ORGANIZATIONS = 3;
const PEOPLE = ["ada", "grace"] as const;

let adaptlyPost: FakeAdaptlyPost;
let organizations: OrganizationRoster[];

function recent<T>(items: readonly T[], back: number): T | undefined {
  return items.at(-1 - (back % Math.max(items.length, 1)));
}

function rosterOf(index: number): OrganizationRoster {
  const roster = organizations[index % ORGANIZATIONS];

  if (roster === undefined) {
    throw new Error("No organization was seeded");
  }

  return roster;
}

async function attemptTo(work: Promise<unknown>): Promise<void> {
  await Promise.allSettled([work]);
}

async function confirm(returned: Return | undefined): Promise<void> {
  if (returned !== undefined) {
    const { accountId, organization, state } = returned;
    const { member, organizationId } = rosterOf(organization);

    await attemptTo(
      contentAccountService.confirm({ accountId, organizationId, state, userId: member.id }),
    );
  }
}

async function newestAccountOf({ organizationId }: OrganizationRoster) {
  const account = await prisma.contentAccount.findFirst({
    where: { organizationId, OR: [{ connectedAt: { not: null } }, { removedAt: { not: null } }] },
    orderBy: { attemptedAt: "desc" },
  });

  return { id: account?.id ?? "none", organizationId };
}

function pass(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

const STEPS = {
  start: async ({ starts, steps }, organization) => {
    const { member, organizationId } = rosterOf(organization);
    const [started] = await Promise.allSettled([
      contentAccountService.start({
        network: "linkedin",
        organizationId,
        organizationSlug: organizationId,
        userId: member.id,
      }),
    ]);

    if (started.status === "fulfilled") {
      const { state } = await prisma.contentAccount.findFirstOrThrow({
        where: { organizationId },
        orderBy: { attemptedAt: "desc" },
      });
      const index = organization % ORGANIZATIONS;
      starts.push({ at: steps, link: started.value, organization: index, state });
    }
  },
  logIn: async ({ returns, starts, steps }, back, person) => {
    const start = recent(starts, back);

    if (start !== undefined && adaptlyPost.canLogIn(start.link)) {
      const username = PEOPLE[person % PEOPLE.length];
      const { returnUrl } = adaptlyPost.logIn(start.link, { displayName: username, username });
      const { organization } = start;
      returns.push({ ...returnedFrom(returnUrl), at: steps, organization });
    }
  },
  confirm: async ({ returns }, back) => confirm(recent(returns, back)),
  confirmBoth: async ({ returns }, first, second) => {
    await Promise.all([confirm(recent(returns, first)), confirm(recent(returns, second))]);
  },
  sendBackTheirAccount: async ({ returns, sentFirst, starts }, back, other) => {
    const start = recent(starts, back);
    const theirs = recent(returns, other);

    if (start !== undefined && theirs !== undefined) {
      const sent = { ...start, accountId: theirs.accountId };

      if (start.at < theirs.at) {
        sentFirst.push(sent);
      }

      await confirm(sent);
    }
  },
  disconnect: async (_, organization) =>
    attemptTo(contentAccountService.disconnect(await newestAccountOf(rosterOf(organization)))),
  restore: async (_, organization) =>
    attemptTo(contentAccountService.restore(await newestAccountOf(rosterOf(organization)))),
  disconnectWhileConfirming: async ({ returns }, back, organization) => {
    const account = await newestAccountOf(rosterOf(organization));
    await Promise.all([
      confirm(recent(returns, back)),
      attemptTo(contentAccountService.disconnect(account)),
    ]);
  },
  restoreWhileReleasing: async (_, organization) => {
    pass(3 * time.ONE_MINUTE);
    const account = await newestAccountOf(rosterOf(organization));
    await Promise.all([
      finishRemovedContentAccounts(),
      attemptTo(contentAccountService.restore(account)),
    ]);
  },
  release: async () => {
    pass(3 * time.ONE_MINUTE);
    await finishRemovedContentAccounts();
  },
  failDeletion: async () => adaptlyPost.refuseNext("DELETE social-accounts"),
  signOut: async (_, organization) => {
    const { organizationId } = rosterOf(organization);
    const account = await prisma.contentAccount.findFirst({
      where: { connectedAt: { not: null }, organizationId },
    });

    if (account?.adaptlyAccountId && adaptlyPost.accounts.has(account.adaptlyAccountId)) {
      adaptlyPost.signOut(account.adaptlyAccountId);
      pass(time.ONE_SECOND);
      await checkContentAccounts();
    }
  },
} satisfies Record<string, Step>;

const stepName = fc.oneof(
  { arbitrary: fc.constantFrom("start", "logIn", "confirm", "sendBackTheirAccount"), weight: 3 },
  {
    arbitrary: fc.constantFrom(
      "confirmBoth",
      "disconnect",
      "disconnectWhileConfirming",
      "failDeletion",
      "release",
      "restore",
      "restoreWhileReleasing",
      "signOut",
    ),
    weight: 1,
  },
) satisfies fc.Arbitrary<keyof typeof STEPS>;

async function connectedAccounts() {
  return prisma.contentAccount.findMany({ where: { connectedAt: { not: null } } });
}

async function expectOwnersStartedTheirConnection({ returns, sentFirst }: World): Promise<void> {
  const connected = await connectedAccounts();
  const ids = connected.map(({ adaptlyAccountId }) => adaptlyAccountId);
  expect(new Set(ids).size).toBe(ids.length);

  for (const { adaptlyAccountId, deletingAt, organizationId, removedAt } of connected) {
    const mayHoldIt = [...returns, ...sentFirst]
      .filter(({ accountId }) => accountId === adaptlyAccountId)
      .map(({ organization }) => rosterOf(organization).organizationId);
    expect(mayHoldIt).toContain(organizationId);
    expect({ deletingAt, removedAt }).toEqual({ deletingAt: null, removedAt: null });
  }
}

async function expectRemovedAccountsToBeGone(): Promise<void> {
  adaptlyPost.recover();
  pass(3 * time.ONE_MINUTE);
  await finishRemovedContentAccounts();
  pass(5 * time.ONE_MINUTE);
  await finishRemovedContentAccounts();

  const held = await prisma.contentAccount.findMany({ where: { adaptlyAccountId: { not: null } } });
  expect(held.filter(({ connectedAt }) => connectedAt === null)).toEqual([]);
  expect([...adaptlyPost.accounts.keys()]).toEqual(
    expect.arrayContaining(held.map(({ adaptlyAccountId }) => adaptlyAccountId)),
  );
}

beforeEach(async () => {
  vi.useFakeTimers({ advanceTimeDelta: 1, shouldAdvanceTime: true, toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
  organizations = await Promise.all(
    Array.from({ length: ORGANIZATIONS }, async () => seedPaidOrganization()),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

it("connects an account to at most one organization, and only to one whose member logged in to it", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(stepName, fc.nat(5), fc.nat(5)), { maxLength: 24, size: "max" }),
      async (run) => {
        await prisma.contentAccount.deleteMany();
        adaptlyPost = setUpAdaptlyPost();
        const world: World = { returns: [], sentFirst: [], starts: [], steps: 0 };

        for (const [name, first, second] of run) {
          world.steps += 1;
          pass(time.ONE_SECOND);
          await STEPS[name](world, first, second);
          await settleBackgroundWork();
          await expectOwnersStartedTheirConnection(world);
        }

        await expectRemovedAccountsToBeGone();
      },
    ),
    {
      numRuns: 60,
      examples: [
        [
          [
            ["start", 0, 0],
            ["start", 1, 0],
            ["logIn", 0, 0],
            ["logIn", 1, 0],
            ["confirmBoth", 0, 1],
          ],
        ],
        [
          [
            ["start", 0, 0],
            ["logIn", 0, 0],
            ["start", 1, 0],
            ["sendBackTheirAccount", 0, 0],
          ],
        ],
        [
          [
            ["start", 0, 0],
            ["start", 1, 0],
            ["logIn", 0, 0],
            ["sendBackTheirAccount", 1, 0],
            ["confirm", 0, 0],
          ],
        ],
      ],
    },
  );
}, 60_000);
