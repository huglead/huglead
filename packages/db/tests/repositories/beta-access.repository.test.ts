import { describe, expect, it, vi } from "vitest";
import { EngineAccessRepository } from "../../src/repositories/engine-access.repository.js";
import { OrganizationRepository } from "../../src/repositories/organization.repository.js";
import { ProductRepository } from "../../src/repositories/product.repository.js";
import {
  seedMember,
  seedOrganization,
  seedProduct,
  seedSubscription,
  seedUser,
} from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

vi.mock("@huglead/storage-values", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/storage-values")>()),
  launchStage: "beta",
}));

const d1 = useScratchPrisma();
const NOW = new Date("2026-06-02T12:00:00.000Z");
const LATER = new Date(NOW.getTime() + 60_000);

function organizations(): OrganizationRepository {
  return new OrganizationRepository(d1.client);
}

describe("OrganizationRepository.startBeta on D1", () => {
  it("starts an organization once, however many starts race, and never a deleted one", async () => {
    await seedOrganization(d1.client, "t_1");
    await seedOrganization(d1.client, "t_gone", { deletedAt: NOW });

    const started = await Promise.all(
      Array.from({ length: 5 }, async () => organizations().startBeta("t_1", NOW)),
    );

    expect(started.filter(Boolean)).toHaveLength(1);
    await expect(organizations().startBeta("t_1", LATER)).resolves.toBe(false);
    await expect(organizations().findById("t_1")).resolves.toMatchObject({ betaStartedAt: NOW });
    await expect(organizations().startBeta("t_gone", NOW)).resolves.toBe(false);
  });
});

describe("an organization of the beta on D1", () => {
  it("has access from its start on, and else counts as one that never paid", async () => {
    for (const [id, betaStartedAt] of [
      ["started", NOW],
      ["waiting", null],
      ["lapsed", null],
    ] as const) {
      await seedOrganization(d1.client, id, { betaStartedAt });
      await seedProduct(d1.client, id, id, { onboardingStep: "review", status: "ready" });
    }

    await seedSubscription(d1.client, "lapsed", { status: "canceled" });
    const access = new EngineAccessRepository(d1.client);

    await expect(access.ofProduct("started")).resolves.toMatchObject({
      hasNeverPaid: false,
      isPaying: true,
    });

    for (const id of ["waiting", "lapsed"]) {
      await expect(access.ofProduct(id)).resolves.toMatchObject({
        hasNeverPaid: true,
        isPaying: false,
      });
    }

    const unfinished = await new ProductRepository(d1.client).listPaidUnfinished({
      limit: 10,
      untouchedSince: LATER,
    });
    expect(unfinished.map(({ id }) => id)).toEqual(["started"]);
  });

  it("isn't a paying one when an owner starts another organization", async () => {
    await seedUser(d1.client, "u_1");

    for (const id of ["one", "two"]) {
      await seedOrganization(d1.client, id, { betaStartedAt: NOW });
      await seedMember(d1.client, id, "u_1", "owner");
    }

    await expect(organizations().ownsPaying("u_1")).resolves.toBe(false);
    await expect(
      organizations().createForOwnerWithinLimit(
        { id: "three", name: "three", slug: "three" },
        "u_1",
        { total: 20, unpaid: 2 },
      ),
    ).resolves.toBeNull();
  });
});
