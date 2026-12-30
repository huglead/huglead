import {
  CampaignStatusSchema,
  type LaunchStage,
  OrganizationPlanStatusSchema,
  ProductStatusSchema,
} from "@huglead/storage-values";
import { describe, expect, it, vi } from "vitest";
import {
  seedOrganizations,
  seedProducts,
  seedQueries,
  seedSignal,
} from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const TEST_TIMEOUT_MS = 60_000;

const NOW = new Date("2026-06-02T00:00:00.000Z");
const PAYING = ["trialing", "active", "past_due"];
const PREVIEWS = {
  none: null,
  ended: NOW,
  open: new Date(NOW.getTime() + 1),
} as const;
const PREVIEW_STATES = ["none", "ended", "open"] as const;

const accessStates = [null, ...OrganizationPlanStatusSchema.options].flatMap((subscription) =>
  (subscription === null ? PREVIEW_STATES : (["open"] as const)).map((preview) => ({
    preview,
    subscription,
  })),
);

const states = CampaignStatusSchema.options.flatMap((campaign) => [
  ...[false, true].flatMap((dropped) =>
    ProductStatusSchema.options.flatMap((product) =>
      [false, true].flatMap((deleted) =>
        accessStates.map((access) => ({
          campaign,
          dropped,
          product,
          deleted,
          startedBeta: false,
          limited: false,
          ...access,
        })),
      ),
    ),
  ),
  ...[false, true].flatMap((deleted) =>
    accessStates.map((access) => ({
      campaign,
      dropped: false,
      product: "ready" as const,
      deleted,
      startedBeta: true,
      limited: false,
      ...access,
    })),
  ),
  ...[false, true].flatMap((startedBeta) =>
    accessStates.map((access) => ({
      campaign,
      dropped: false,
      product: "ready" as const,
      deleted: false,
      startedBeta,
      limited: true,
      ...access,
    })),
  ),
]);

type State = (typeof states)[number];

function hasAccess({ preview, startedBeta, subscription }: State, stage: LaunchStage): boolean {
  const isPaying = subscription !== null && PAYING.includes(subscription);

  return stage === "beta"
    ? startedBeta || isPaying || preview === "open"
    : isPaying || (subscription === null && preview === "open");
}

function isLive(state: State, stage: LaunchStage): boolean {
  const { campaign, deleted, dropped, limited, product } = state;
  const isStopped = stage === "beta" && limited;
  const mayBeSearched = !dropped && campaign === "active" && product !== "paused" && !deleted;

  return mayBeSearched && !isStopped && hasAccess(state, stage);
}

async function repositoriesAt(launchStage: LaunchStage) {
  vi.resetModules();
  vi.doMock("@huglead/storage-values", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@huglead/storage-values")>()),
    launchStage,
  }));
  const { SignalGradeRepository } =
    await import("../../src/repositories/signal-grade.repository.js");
  const { SignalQueryRepository } =
    await import("../../src/repositories/signal-query.repository.js");

  return {
    grades: new SignalGradeRepository(d1.client),
    queries: new SignalQueryRepository(d1.client),
  };
}

async function seedStates(): Promise<void> {
  const { client } = d1;
  const rows = states.map((state, index) => ({ ...state, id: String(index) }));
  await seedOrganizations(
    client,
    rows.map(({ deleted, id, limited, startedBeta }) => ({
      id,
      betaStartedAt: startedBeta ? NOW : null,
      deletedAt: deleted ? NOW : null,
      leadLimitReachedAt: limited ? NOW : null,
    })),
  );
  await seedProducts(
    client,
    rows.map(({ id, preview, product: status }) => ({
      id,
      organizationId: id,
      previewEndsAt: PREVIEWS[preview],
      status,
    })),
  );
  await client.campaign.updateMany({
    where: { id: { in: rows.flatMap(({ campaign, id }) => (campaign === "paused" ? [id] : [])) } },
    data: { status: "paused" },
  });
  await client.organizationSubscription.createMany({
    data: rows.flatMap(({ id, subscription: status }) =>
      status === null
        ? []
        : [
            {
              organizationId: id,
              paddleSubscriptionId: `sub_${id}`,
              plan: "solo" as const,
              status,
            },
          ],
    ),
  });
  await seedQueries(client, ["shared", ...rows.map(({ id }) => id)]);
  await client.productQuery.createMany({
    data: rows.flatMap(({ dropped, id }) =>
      [id, "shared"].map((queryId) => ({
        campaignId: id,
        organizationId: id,
        productId: id,
        queryId,
        droppedAt: dropped ? NOW : null,
      })),
    ),
  });
}

describe("a live subscriber on D1", () => {
  it(
    "is the same for keeping a search active and for grading what it finds, in every state and stage",
    async () => {
      await seedStates();
      await seedSignal(d1.client, "s_1", { postedAt: NOW });
      await d1.client.querySignal.create({ data: { queryId: "shared", signalId: "s_1" } });

      for (const [stage, count] of [
        ["paid", 24],
        ["beta", 26],
      ] as const) {
        const live = states.flatMap((state, index) =>
          isLive(state, stage) ? [String(index)] : [],
        );
        const { grades, queries } = await repositoriesAt(stage);
        await d1.client.signalGrade.deleteMany();
        await queries.syncStatuses({ now: NOW, previewEndsAfter: NOW });
        await grades.createPending({
          now: NOW,
          peopleLimit: { max: 0, since: NOW },
          postedAfter: NOW,
          previewEndsAfter: NOW,
          queryId: "shared",
        });

        const active = await d1.client.signalQuery.findMany({
          where: { status: "active", id: { not: "shared" } },
        });
        const graded = await d1.client.signalGrade.findMany();
        expect(live, stage).toHaveLength(count);
        expect(active.map(({ id }) => id).toSorted(), stage).toEqual(live.toSorted());
        expect(graded.map(({ productId }) => productId).toSorted(), stage).toEqual(live.toSorted());
      }
    },
    TEST_TIMEOUT_MS,
  );
});
