import {
  type LaunchStage,
  OrganizationPlanStatusSchema,
  ProductStatusSchema,
} from "@huglead/storage-values";
import { describe, expect, it, vi } from "vitest";
import {
  seedOrganization,
  seedProduct,
  seedQuery,
  seedSignal,
  seedSubscription,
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

const states = [
  ...[false, true].flatMap((dropped) =>
    ProductStatusSchema.options.flatMap((product) =>
      [false, true].flatMap((deleted) =>
        accessStates.map((access) => ({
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
      dropped: false,
      product: "ready" as const,
      deleted: false,
      startedBeta,
      limited: true,
      ...access,
    })),
  ),
];

type State = (typeof states)[number];

function hasAccess({ preview, startedBeta, subscription }: State, stage: LaunchStage): boolean {
  const isPaying = subscription !== null && PAYING.includes(subscription);

  return stage === "beta"
    ? startedBeta || isPaying || preview === "open"
    : isPaying || (subscription === null && preview === "open");
}

function isLive(state: State, stage: LaunchStage): boolean {
  const { deleted, dropped, limited, product } = state;
  const isStopped = stage === "beta" && limited;

  return !dropped && product !== "paused" && !deleted && !isStopped && hasAccess(state, stage);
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

async function seedState(state: State, index: number): Promise<void> {
  const id = String(index);
  await seedOrganization(d1.client, id, {
    betaStartedAt: state.startedBeta ? NOW : null,
    deletedAt: state.deleted ? NOW : null,
    leadLimitReachedAt: state.limited ? NOW : null,
  });
  await seedProduct(d1.client, id, id, {
    previewEndsAt: PREVIEWS[state.preview],
    status: state.product,
  });
  await seedQuery(d1.client, id);

  if (state.subscription !== null) {
    await seedSubscription(d1.client, id, { status: state.subscription });
  }

  for (const queryId of [id, "shared"]) {
    await d1.client.productQuery.create({
      data: {
        organizationId: id,
        productId: id,
        queryId,
        droppedAt: state.dropped ? NOW : null,
      },
    });
  }
}

describe("a live subscriber on D1", () => {
  it(
    "is the same for keeping a search active and for grading what it finds, in every state and stage",
    async () => {
      await seedQuery(d1.client, "shared");
      await seedSignal(d1.client, "s_1", { postedAt: NOW });
      await d1.client.querySignal.create({ data: { queryId: "shared", signalId: "s_1" } });
      await Promise.all(states.map(seedState));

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
