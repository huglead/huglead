import fc from "fast-check";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import type { FakeUnipile } from "../helpers/fake-unipile.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { sendKinds, sendStepsArbitrary, SendWorld } from "../helpers/send-world.js";
import { setUpSending } from "../helpers/sending.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { prisma } = await import("@huglead/db");

const RUNS_PER_KIND = 6;

let organization: OrganizationRoster;
let unipile: FakeUnipile;
let accounts: Record<"email" | "linkedin", string>;

async function connect(kind: "email" | "linkedin"): Promise<string> {
  const {
    id,
    name,
    provider,
    user_id: providerUserId,
  } = unipile.addAccount(kind === "email" ? "google" : "linkedin");
  const now = new Date();
  await prisma.sendingAccount.create({
    data: {
      attemptedAt: now,
      connectedAt: now,
      kind,
      name,
      organizationId: organization.organizationId,
      provider,
      providerUserId,
      state: id,
      unipileAccountId: id,
      userId: organization.member.id,
    },
  });

  return id;
}

beforeAll(async () => {
  organization = await seedPaidOrganization();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "log").mockReturnValue(undefined);
  unipile = setUpSending();
  accounts = { email: await connect("email"), linkedin: await connect("linkedin") };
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

describe("nobody gets the same message twice (integration)", () => {
  it.each(sendKinds)(
    "whatever happens to one %s, unless the member was told and pressed again",
    async (kind) => {
      await fc.assert(
        fc.asyncProperty(sendStepsArbitrary, async (steps) => {
          const world = await SendWorld.open({ accounts, kind, organization, unipile });

          for (const step of steps) {
            expect(await world.take(step)).toEqual([]);
          }
        }),
        { numRuns: RUNS_PER_KIND },
      );
    },
    180_000,
  );
});
