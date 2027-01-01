import fc from "fast-check";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import type { FakeUnipile } from "../helpers/fake-unipile.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import {
  connectAccount,
  type ConnectedAccounts,
  lostThenMarkedSent,
  plainStep,
  providerArbitrary,
  type SendKind,
  sendKinds,
  sendStepsArbitrary,
  SendWorld,
} from "../helpers/send-world.js";
import { setUpSending } from "../helpers/sending.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { prisma, repositories } = await import("@huglead/db");
const { sendEmail } = await import("../../src/engine/vendors/unipile-email.js");

const RUNS_PER_KIND = 6;

let organization: OrganizationRoster;
let unipile: FakeUnipile;
let accounts: ConnectedAccounts;

beforeAll(async () => {
  organization = await seedPaidOrganization();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "log").mockReturnValue(undefined);
  unipile = setUpSending();
  accounts = {
    email: await connectAccount(unipile, organization, "email"),
    linkedin: await connectAccount(unipile, organization, "linkedin"),
  };
});

afterEach(async () => {
  await settleBackgroundWork();
  await prisma.sendingAccount.deleteMany();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

describe("the worlds this is tried in (integration)", () => {
  const open = async (kind: SendKind) => SendWorld.open({ accounts, kind, organization, unipile });

  it("tell of an email that nobody pressed for", async () => {
    const world = await open("email");
    await expect(world.take(plainStep)).resolves.toEqual([]);

    await sendEmail(accounts.email, {
      html: null,
      repliesTo: null,
      sendTo: "robin@example.com",
      subject: "Hello",
      text: "Hi",
    });

    await expect(world.take(plainStep)).resolves.toEqual(["Something was sent without a press"]);
  });

  it.each(sendKinds)("tell of a Huglead that refuses every press on one %s", async (kind) => {
    const world = await open(kind);
    vi.spyOn(repositories.leadMessage, "claimFirst").mockResolvedValue(false);
    vi.spyOn(repositories.leadMessage, "claimAnswer").mockResolvedValue(false);

    await expect(world.take(plainStep)).resolves.toEqual([
      "A press that was offered did nothing, and nothing says why",
    ]);
  });

  it("tell of a Huglead where every press fails, even when it says so", async () => {
    const world = await open("email");
    const { claimFirst } = repositories.leadMessage;
    vi.spyOn(repositories.leadMessage, "claimFirst").mockImplementation(async (press) => {
      await claimFirst.call(repositories.leadMessage, press);
      await repositories.leadMessage.markFailed(press, "unavailable");
      return false;
    });

    await expect(world.take(plainStep)).resolves.toEqual([]);
    await expect(world.finish()).resolves.toEqual(["Nothing can be sent to this lead any more"]);
  });
});

describe("nobody gets the same message twice (integration)", () => {
  it.each(["comment", "email", "message"] as const)(
    "even after the member marked one unclear %s as sent",
    async (kind) => {
      const world = await SendWorld.open({ accounts, kind, organization, unipile });

      for (const step of lostThenMarkedSent) {
        await expect(world.take(step)).resolves.toEqual([]);
      }

      await expect(world.take(plainStep)).resolves.toEqual([]);
      await expect(world.pressedRows()).resolves.toEqual([
        expect.objectContaining({ state: "sent" }),
      ]);
    },
  );

  it.each(sendKinds)(
    "whatever happens to one %s, unless the member was told and pressed again",
    async (kind) => {
      await fc.assert(
        fc.asyncProperty(sendStepsArbitrary(kind), providerArbitrary, async (steps, provider) => {
          const { countsLists, hasOlderMail, offsets } = provider;
          Object.assign(unipile, { countsLists, offsets });
          const options = { accounts, hasOlderMail, kind, organization, unipile };
          const world = await SendWorld.open(options);

          for (const step of steps) {
            expect(await world.take(step)).toEqual([]);
          }

          expect(await world.finish()).toEqual([]);
        }),
        { numRuns: RUNS_PER_KIND },
      );
    },
    180_000,
  );
});
