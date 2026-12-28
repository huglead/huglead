import { describe, expect, it, vi } from "vitest";
import { CampaignRepository } from "../../src/repositories/campaign.repository.js";
import { EngineAccessRepository } from "../../src/repositories/engine-access.repository.js";
import { OrganizationRepository } from "../../src/repositories/organization.repository.js";
import { ProductRepository } from "../../src/repositories/product.repository.js";
import {
  seedMember,
  seedOrganization,
  seedProduct,
  seedQuery,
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
    for (const [id, betaStartedAt, leadLimitReachedAt] of [
      ["started", NOW, null],
      ["stopped", NOW, NOW],
      ["waiting", null, null],
      ["lapsed", null, null],
    ] as const) {
      await seedOrganization(d1.client, id, { betaStartedAt, leadLimitReachedAt });
      await seedProduct(d1.client, id, id, { onboardingStep: "review", status: "ready" });
    }

    await seedSubscription(d1.client, "lapsed", { status: "canceled" });
    const access = new EngineAccessRepository(d1.client);

    for (const [id, maySearch] of [
      ["started", true],
      ["stopped", false],
    ] as const) {
      await expect(access.ofProduct(id)).resolves.toMatchObject({
        hasNeverPaid: false,
        isPaying: true,
        maySearch,
      });
    }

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

  it("shares a search until its account is out of leads", async () => {
    await seedQuery(d1.client, "q_1");

    for (const [id, leadLimitReachedAt] of [
      ["searching", null],
      ["stopped", NOW],
    ] as const) {
      await seedOrganization(d1.client, id, { betaStartedAt: NOW, leadLimitReachedAt });
      await seedProduct(d1.client, id, id, { status: "ready" });
      await d1.client.productQuery.create({
        data: { campaignId: id, organizationId: id, productId: id, queryId: "q_1" },
      });
    }

    const subscribers = await new EngineAccessRepository(d1.client).ofQuery({
      previewEndsAfter: NOW,
      queryId: "q_1",
    });
    expect(subscribers.map(({ productId }) => productId)).toEqual(["searching"]);
  });

  it("starts and plans its active campaigns until its account is out of leads", async () => {
    for (const [id, betaStartedAt, leadLimitReachedAt] of [
      ["started", NOW, null],
      ["stopped", NOW, NOW],
      ["waiting", null, null],
    ] as const) {
      await seedOrganization(d1.client, id, { betaStartedAt, leadLimitReachedAt });
      await seedProduct(d1.client, id, id, { status: "ready" });
      await d1.client.campaign.createMany({
        data: (["active", "paused"] as const).map((status) => ({
          id: `${id}_${status}`,
          name: status,
          organizationId: id,
          productId: id,
          status,
        })),
      });
    }

    await d1.client.campaign.updateMany({ data: { trackedEvents: ["job_change"] } });
    const campaigns = new CampaignRepository(d1.client);
    const inOneMinute = new Date(Date.now() + 60_000);

    for (const listed of [
      await campaigns.listPayingWithChosenEvents(),
      await campaigns.listPayingWithoutOldPlan({
        plannedBefore: NOW,
        unchangedSince: inOneMinute,
      }),
    ]) {
      expect(listed.map(({ campaignId }) => campaignId).toSorted()).toEqual([
        "started",
        "started_active",
      ]);
    }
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
