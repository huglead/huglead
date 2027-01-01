import { BuyingEvent, MessageMode } from "@huglead/storage-values";
import type { Prisma } from "@prisma/client";
import fc from "fast-check";
import assert from "node:assert/strict";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type Campaign,
  CampaignRepository,
  type CampaignRoom,
  type CampaignUpdate,
  type NewCampaign,
  productOfCampaign,
} from "../../src/repositories/campaign.repository.js";
import { type Product, ProductRepository } from "../../src/repositories/product.repository.js";
import {
  seedOrganization,
  seedProduct,
  seedQuery,
  seedSubscription,
} from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const PROPERTY_TIMEOUT_MS = 60_000;

const stringList = fc.array(fc.string({ unit: "binary", maxLength: 30 }), { maxLength: 5 });
const settings = fc.record({
  icp: fc.string({ unit: "binary", maxLength: 30 }),
  campaignGoal: fc.option(fc.string({ unit: "binary", maxLength: 30 }), { nil: null }),
  exclusions: stringList,
  keywords: stringList,
  keywordSuggestions: stringList,
  messageMode: fc.constantFrom(...Object.values(MessageMode)),
  painPoints: stringList,
  targetTitles: stringList,
  targetIndustries: stringList,
  targetLocations: stringList,
  targetCompanyTypes: stringList,
  targetCompanySizes: stringList,
  tone: fc.option(fc.string({ unit: "binary", maxLength: 30 }), { nil: null }),
  trackedEvents: fc.option(fc.subarray(Object.values(BuyingEvent)), { freq: 1, nil: null }),
  voice: fc.string({ unit: "binary", maxLength: 30 }),
});

const renamed = fc
  .tuple(settings, fc.string({ unit: "binary", minLength: 1, maxLength: 30 }))
  .map(([changes, name]) => ({ ...changes, name }));

function campaigns(): CampaignRepository {
  return new CampaignRepository(d1.client);
}

function products(): ProductRepository {
  return new ProductRepository(d1.client);
}

async function readCampaign(id = "p_1"): Promise<Campaign> {
  const campaign = await campaigns().findById(id);
  assert(campaign);

  return campaign;
}

async function readProduct(): Promise<Product> {
  const product = await products().findById("p_1");
  assert(product);

  return product;
}

async function seedSecondCampaign(
  id: string,
  data: Partial<Prisma.CampaignUncheckedCreateInput> = {},
): Promise<void> {
  await d1.client.campaign.create({
    data: { id, name: id, organizationId: "t_1", productId: "p_1", ...data },
  });
}

beforeEach(async () => {
  await seedOrganization(d1.client, "t_1");
  await seedProduct(d1.client, "p_1", "t_1", { status: "building" });
});

describe("the first campaign of a product on D1", () => {
  it("is there from the insert, with the product's id and nothing set", async () => {
    const { createdAt, updatedAt } = await readProduct();

    await expect(campaigns().listByOrganizationId("t_1")).resolves.toEqual([
      {
        id: "p_1",
        organizationId: "t_1",
        productId: "p_1",
        name: "Main campaign",
        status: "active",
        icp: "",
        campaignGoal: null,
        exclusions: [],
        keywords: [],
        keywordSuggestions: [],
        messageMode: "ai",
        painPoints: [],
        targetCompanySizes: [],
        targetCompanyTypes: [],
        targetIndustries: [],
        targetLocations: [],
        targetTitles: [],
        tone: null,
        trackedEvents: null,
        version: 0,
        voice: "",
        createdAt,
        updatedAt,
      },
    ]);
  });

  it(
    "is there for every product, whichever way and in whatever state it was inserted",
    async () => {
      let index = 0;
      const status = fc.constantFrom("building", "needs_description", "ready");

      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.record({ isSeeded: fc.boolean(), status }), { minLength: 1, maxLength: 4 }),
          async (inserts) => {
            const inserted = inserts.map((insert) => ({ ...insert, id: `p_any_${index++}` }));

            await Promise.all(
              inserted.map(async ({ id, isSeeded, status }) => {
                await seedOrganization(d1.client, `t_${id}`);

                return isSeeded
                  ? seedProduct(d1.client, id, `t_${id}`, { status })
                  : products().createIfOrganizationHasNone({
                      id,
                      name: id,
                      organizationId: `t_${id}`,
                      status,
                      url: null,
                    });
              }),
            );

            const without = await d1.client.product.count({ where: { campaigns: { none: {} } } });
            expect(without).toBe(0);

            for (const { id } of inserted) {
              await expect(campaigns().listByProductId(id)).resolves.toMatchObject([
                { id, organizationId: `t_${id}`, status: "active" },
              ]);
            }
          },
        ),
        { numRuns: 15 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("CampaignRepository on D1", () => {
  it(
    "stores and reads back every setting as it was updated",
    async () => {
      await fc.assert(
        fc.asyncProperty(settings, async (changes) => {
          const updated = await campaigns().updateIfUnchanged(await readCampaign(), changes);

          expect(updated).toMatchObject(changes);
          await expect(readCampaign()).resolves.toEqual(updated);
          await expect(
            d1.client.campaign.findUniqueOrThrow({ where: { id: "p_1" } }),
          ).resolves.toEqual(updated);
        }),
        { numRuns: 25 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it.each([
    ["exclusions", [1]],
    ["keywords", [null]],
    ["targetTitles", "owner"],
    ["trackedEvents", ["moved_house"]],
  ])("names the malformed %s column", async (column, value) => {
    await d1.client.campaign.update({ where: { id: "p_1" }, data: { [column]: value } });

    await expect(campaigns().findById("p_1")).rejects.toThrow(`campaign.${column}`);
  });

  it("lists the campaigns of a product or an organization, the oldest first", async () => {
    const { createdAt } = await readCampaign();
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_2", "t_2");
    await seedSecondCampaign("c_newer", { createdAt: new Date(createdAt.getTime() + 2) });
    await seedSecondCampaign("c_older", { createdAt: new Date(createdAt.getTime() + 1) });
    const ids = ["p_1", "c_older", "c_newer"];

    const ofProduct = await campaigns().listByProductId("p_1");
    const ofOrganization = await campaigns().listByOrganizationId("t_1");

    expect(ofProduct.map(({ id }) => id)).toEqual(ids);
    expect(ofOrganization).toEqual(ofProduct);
    await expect(campaigns().listByOrganizationId("t_none")).resolves.toEqual([]);
    await expect(campaigns().findById("c_none")).resolves.toBeNull();
  });

  it("finds a campaign only together with its own organization", async () => {
    await seedSecondCampaign("c_2");
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_2", "t_2");

    await expect(campaigns().findOfOrganization("t_1", "c_2")).resolves.toMatchObject({
      id: "c_2",
      productId: "p_1",
    });
    await expect(campaigns().findOfOrganization("t_2", "c_2")).resolves.toBeNull();
    await expect(campaigns().findOfOrganization("t_1", "p_2")).resolves.toBeNull();
    await expect(campaigns().findOfOrganization("t_1", "c_none")).resolves.toBeNull();
  });

  it("reads the campaigns of an organization without scanning those of others", async () => {
    const [plan] = await readPlans(d1, async () => campaigns().listByOrganizationId("t_1"));

    expect(plan?.filter((step) => step.startsWith("SCAN"))).toEqual([]);
  });

  it("lists the ready products of paying organizations whose founder chose the events, even none", async () => {
    const chosen = { trackedEvents: ["job_change"] };
    const cases = {
      p_chosen: { campaign: chosen, status: "ready", subscription: "active" },
      p_chose_none: { campaign: { trackedEvents: [] }, status: "ready", subscription: "trialing" },
      p_undecided: { campaign: {}, status: "ready", subscription: "active" },
      p_building: { campaign: chosen, status: "building", subscription: "active" },
      p_paused: {
        campaign: { ...chosen, status: "paused" },
        status: "ready",
        subscription: "active",
      },
      p_lapsed: { campaign: chosen, status: "ready", subscription: "canceled" },
    } as const;

    for (const [id, { campaign, status, subscription }] of Object.entries(cases)) {
      const organizationId = `t_${id}`;
      await seedOrganization(d1.client, organizationId);
      await seedSubscription(d1.client, organizationId, { status: subscription });
      await seedProduct(d1.client, id, organizationId, { status });
      await d1.client.campaign.update({ where: { id }, data: campaign });
    }

    const listed = await campaigns().listPayingWithChosenEvents();
    expect(listed.map(({ campaignId, name }) => [campaignId, name]).toSorted()).toEqual([
      ["p_chose_none", "p_chose_none"],
      ["p_chosen", "p_chosen"],
    ]);
  });
});

describe("campaigns that follow a search on D1", () => {
  it("are the active ones of paying products that did not drop it, up to a limit", async () => {
    await seedQuery(d1.client, "q_1");
    await seedQuery(d1.client, "q_2");
    const followers = [
      ["f_1", { queryId: "q_1" }, "active"],
      ["f_2", { queryId: "q_1" }, "active"],
      ["f_dropped", { droppedAt: new Date(0), queryId: "q_1" }, "active"],
      ["f_other", { queryId: "q_2" }, "active"],
      ["f_unpaid", { queryId: "q_1" }, "canceled"],
    ] as const;

    for (const [id, query, status] of followers) {
      await seedOrganization(d1.client, id);
      await seedSubscription(d1.client, id, { status });
      await seedProduct(d1.client, id, id, { status: "ready" });
      await d1.client.productQuery.create({
        data: { campaignId: id, organizationId: id, productId: id, ...query },
      });
    }

    const list = async (limit: number) =>
      (await campaigns().listPayingFollowers("q_1", limit)).map(({ campaignId }) => campaignId);
    await expect(list(3)).resolves.toEqual(["f_1", "f_2"]);
    await expect(list(1)).resolves.toEqual(["f_1"]);
  });
});

describe("campaigns without an old search plan on D1", () => {
  const SINCE = new Date("2026-06-02T00:00:00.000Z");
  const EARLIER = new Date(SINCE.getTime() - 1);
  const LATER = new Date(SINCE.getTime() + 1);
  const PLANNED_BEFORE = new Date("2026-06-01T00:00:00.000Z");

  it("are the active ones of set-up, paying products that nobody changed for a while", async () => {
    const owner = { organizationId: "t_1", productId: "p_1", updatedAt: SINCE };
    await seedSubscription(d1.client, "t_1");
    await d1.client.product.update({
      where: { id: "p_1" },
      data: { status: "ready", updatedAt: SINCE },
    });
    await seedQuery(d1.client, "q_1");
    const cases: Record<string, Partial<Prisma.CampaignUncheckedCreateInput>> = {
      c_new: {},
      c_changed: { updatedAt: LATER },
      c_paused: { status: "paused" },
      c_keywords_only: {
        queries: {
          create: { ...owner, createdAt: new Date(0), origin: "keyword", queryId: "q_1" },
        },
      },
      c_partly_planned: {
        queries: {
          create: { ...owner, createdAt: PLANNED_BEFORE, origin: "planned", queryId: "q_1" },
        },
      },
      c_planned: {
        queries: {
          create: {
            ...owner,
            createdAt: new Date(PLANNED_BEFORE.getTime() - 1),
            droppedAt: SINCE,
            origin: "planned",
            queryId: "q_1",
          },
        },
      },
    };

    for (const [id, data] of Object.entries(cases)) {
      await seedSecondCampaign(id, { ...owner, ...data });
    }

    const list = async (unchangedSince = SINCE) =>
      (
        await campaigns().listPayingWithoutOldPlan({
          plannedBefore: PLANNED_BEFORE,
          unchangedSince,
        })
      )
        .map(({ campaignId }) => campaignId)
        .toSorted();
    await expect(list()).resolves.toEqual(["c_keywords_only", "c_new", "c_partly_planned"]);
    await expect(list(EARLIER)).resolves.toEqual([]);

    const unfinished = [
      { onboardingStep: "payment" },
      { previewEndsAt: SINCE },
      { status: "building" },
      { updatedAt: LATER },
    ] as const;

    for (const data of unfinished) {
      await d1.client.product.update({ where: { id: "p_1" }, data: { updatedAt: SINCE, ...data } });
      await expect(list()).resolves.toEqual([]);
      await d1.client.product.update({
        where: { id: "p_1" },
        data: { onboardingStep: null, previewEndsAt: null, status: "ready", updatedAt: SINCE },
      });
    }

    await d1.client.organizationSubscription.updateMany({ data: { status: "canceled" } });
    await expect(list()).resolves.toEqual([]);
  });
});

describe("changing a campaign on D1", () => {
  it("lets only one of several writers win who read the same campaign", async () => {
    const read = await readCampaign();

    const results = await Promise.all(
      ["A", "B", "C", "D"].map(async (icp) => campaigns().updateIfUnchanged(read, { icp })),
    );

    const winners = results.filter((result) => result !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.updatedAt.getTime()).toBeGreaterThan(read.updatedAt.getTime());
    await expect(readCampaign()).resolves.toEqual(winners[0]);
  });

  it("changes nothing once the product it is saved with changed", async () => {
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
    await products().updateIfUnchanged(product, { name: "Renamed" });

    await expect(
      campaigns().updateIfUnchanged(campaign, { icp: "Studios" }, { product }),
    ).resolves.toBeNull();
    await expect(readCampaign()).resolves.toEqual(campaign);

    await expect(
      campaigns().updateIfUnchanged(campaign, { icp: "Studios" }, { product: await readProduct() }),
    ).resolves.toMatchObject({ icp: "Studios" });
  });

  it.each(["saveProgress", "updateIfUnchanged"] as const)(
    "gives a name with %s only while the other names are those that were seen",
    async (writer) => {
      await seedSecondCampaign("c_2");
      await seedOrganization(d1.client, "t_2");
      await seedProduct(d1.client, "p_2", "t_2");
      const product = await readProduct();
      const rename = async (otherNames: readonly string[]) =>
        campaigns()[writer](
          await readCampaign("c_2"),
          { name: "Clinics" },
          { otherNames, product },
        );

      await expect(rename([])).resolves.toBeNull();
      await expect(readCampaign("c_2")).resolves.toMatchObject({ name: "c_2", version: 0 });

      await campaigns()[writer](await readCampaign(), { icp: "Studios" }, { product });
      await expect(rename(["Main campaign"])).resolves.toMatchObject({
        name: "Clinics",
        version: 1,
      });
    },
  );

  it.each(["saveProgress", "updateIfUnchanged"] as const)(
    "gives a name with %s next to more campaigns than a query has parameters",
    async (writer) => {
      const others = Array.from({ length: 120 }, (_, index) => `Campaign ${String(index)}`);

      for (const name of others) {
        await seedSecondCampaign(name);
      }

      const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
      const written = await campaigns()[writer](
        campaign,
        { name: "Clinics" },
        { otherNames: others, product },
      );

      expect(written).toMatchObject({ name: "Clinics", version: 1 });
    },
  );

  it.each(["saveProgress", "updateIfUnchanged"] as const)(
    "gives no name with %s once the campaign or its product changed",
    async (writer) => {
      const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
      const rename = async () =>
        campaigns()[writer](campaign, { name: "Clinics" }, { otherNames: [], product });
      await products().updateIfUnchanged(product, { name: "Renamed" });
      await expect(rename()).resolves.toBeNull();

      await d1.client.product.update({ where: { id: "p_1" }, data: product });
      await campaigns().updateIfUnchanged(campaign, { icp: "Studios" });
      await expect(rename()).resolves.toBeNull();

      await expect(readCampaign()).resolves.toMatchObject({
        icp: "Studios",
        name: "Main campaign",
      });
    },
  );

  it(
    "stores and reads back every setting that is saved together with a name",
    async () => {
      await fc.assert(
        fc.asyncProperty(renamed, async (changes) => {
          const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);

          const written = await campaigns().updateIfUnchanged(campaign, changes, {
            otherNames: [],
            product,
          });

          expect(written).toMatchObject({ ...changes, version: campaign.version + 1 });
          await expect(readCampaign()).resolves.toEqual(written);
        }),
        { numRuns: 25 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("stops a save of the product once its campaign changed", async () => {
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
    await campaigns().updateIfUnchanged(campaign, { icp: "Studios" });
    const writers = ["saveProgress", "updateIfUnchanged"] as const;

    for (const writer of writers) {
      const save = async (seen: Campaign) =>
        products()[writer](product, { name: writer }, { campaign: seen });

      expect(await save(campaign)).toBeOneOf([false, null]);
      await expect(readProduct()).resolves.toEqual(product);
      expect(await save(await readCampaign())).toBeTruthy();
      await d1.client.product.update({ where: { id: "p_1" }, data: product });
    }
  });

  it(
    "undoes a write as if it never happened, and nothing that was written since",
    async () => {
      await fc.assert(
        fc.asyncProperty(settings, renamed, async (stored, changes) => {
          await campaigns().updateIfUnchanged(await readCampaign(), stored);
          const before = await readCampaign();
          const written = await campaigns().updateIfUnchanged(before, changes);
          assert(written);

          await campaigns().undo(written, changes, before);
          await expect(readCampaign()).resolves.toEqual(before);

          const newer = await campaigns().updateIfUnchanged(before, { icp: "Newer" });
          await campaigns().undo(written, changes, before);
          await expect(readCampaign()).resolves.toEqual(newer);
        }),
        { numRuns: 15 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("undoes only the columns of the write, and keeps the progress saved before it", async () => {
    const [before, product] = await Promise.all([readCampaign(), readProduct()]);
    const titles = { targetTitles: ["Studio owner"] };
    const words = { keywordSuggestions: ["unpaid work"] };
    await campaigns().saveProgress(before, titles, { product });

    const written = await campaigns().updateIfUnchanged(before, words);
    assert(written);
    await campaigns().undo(written, words, before);

    await expect(readCampaign()).resolves.toEqual({ ...before, ...titles, version: 1 });
  });

  it.each(["saveProgress", "updateIfUnchanged"] as const)(
    "moves its version on when %s changes what the person edits, and with nothing else",
    async (writer) => {
      const write = async (data: CampaignUpdate) => {
        const product = await readProduct();
        return campaigns()[writer](await readCampaign(), data, { product });
      };

      await write({
        icp: undefined,
        keywordSuggestions: ["unpaid work"],
        messageMode: "template",
        status: "active",
      });
      await expect(readCampaign()).resolves.toMatchObject({ version: 0 });

      await write({ painPoints: ["late invoices"] });
      await write({ keywordSuggestions: [], tone: null });
      await expect(readCampaign()).resolves.toMatchObject({ version: 2 });
    },
  );

  it("stops a write that was made for another version, also between two saves of progress", async () => {
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
    const seen = { product, version: campaign.version };

    await expect(campaigns().saveProgress(campaign, { icp: "First" }, seen)).resolves.toMatchObject(
      { icp: "First", version: 1 },
    );
    await expect(campaigns().saveProgress(campaign, { icp: "Second" }, seen)).resolves.toBeNull();
    await expect(
      campaigns().updateIfUnchanged(campaign, { icp: "Third" }, seen),
    ).resolves.toBeNull();

    await expect(readCampaign()).resolves.toMatchObject({ icp: "First" });
  });
});

describe("CampaignRepository.saveMessageMode on D1", () => {
  it("saves the choice of one campaign and touches nothing else", async () => {
    await seedSecondCampaign("c_2");
    const [first, second] = [await readCampaign(), await readCampaign("c_2")];

    await campaigns().saveMessageMode("c_2", "template");

    await expect(readCampaign("c_2")).resolves.toEqual({ ...second, messageMode: "template" });
    await expect(readCampaign()).resolves.toEqual(first);
  });
});

describe("CampaignRepository.saveFirstTrackedEvents on D1", () => {
  it("gives one campaign its first events, and changes none that were chosen", async () => {
    await seedSecondCampaign("c_2");
    await seedSecondCampaign("c_none", { trackedEvents: [] });
    const [first, second, none] = await Promise.all(["p_1", "c_2", "c_none"].map(readCampaign));

    await campaigns().saveFirstTrackedEvents("c_2", ["job_change", "funding"]);
    await campaigns().saveFirstTrackedEvents("c_2", ["hiring_surge"]);
    await campaigns().saveFirstTrackedEvents("c_none", ["funding"]);

    await expect(readCampaign("c_2")).resolves.toEqual({
      ...second,
      trackedEvents: ["job_change", "funding"],
    });
    await expect(readCampaign("c_none")).resolves.toEqual(none);
    await expect(readCampaign()).resolves.toEqual(first);
  });
});

describe("CampaignRepository.saveProgress on D1", () => {
  it("stores fields as often as asked without counting as a change", async () => {
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
    const titles = { targetTitles: ["Studio owner"] };
    const words = { keywords: ["late invoices"], keywordSuggestions: ["unpaid work"] };

    await campaigns().saveProgress(campaign, titles, { product });
    await campaigns().saveProgress(campaign, words, { product });

    const progressed = { ...campaign, ...titles, ...words, version: 2 };
    await expect(readCampaign()).resolves.toEqual(progressed);
  });

  it.each<[string, (campaign: Campaign, product: Product) => Promise<unknown>]>([
    [
      "the person saved the campaign",
      async (campaign) => campaigns().updateIfUnchanged(campaign, { icp: "Studios" }),
    ],
    [
      "the person saved the product",
      async (_campaign, product) => products().updateIfUnchanged(product, { name: "Renamed" }),
    ],
    [
      "the run ended",
      async (_campaign, product) => products().updateIfUnchanged(product, { status: "ready" }),
    ],
  ])("stores nothing once %s", async (_case, change) => {
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
    await change(campaign, product);
    const before = await readCampaign();

    await expect(
      campaigns().saveProgress(campaign, { targetTitles: ["Late"] }, { product }),
    ).resolves.toBeNull();
    await expect(readCampaign()).resolves.toEqual(before);
  });

  it("stores nothing for a product that no run is building", async () => {
    await d1.client.product.update({ where: { id: "p_1" }, data: { status: "ready" } });
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);

    await expect(
      campaigns().saveProgress(campaign, { targetTitles: ["Late"] }, { product }),
    ).resolves.toBeNull();
  });
});

describe("productOfCampaign", () => {
  it.each([
    ["building", "active", "building"],
    ["building", "paused", "building"],
    ["needs_description", "active", "needs_description"],
    ["ready", "active", "ready"],
    ["ready", "paused", "paused"],
  ] as const)(
    "is, for a %s product with an %s campaign, %s",
    async (productStatus, campaignStatus, expected) => {
      const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);

      const combined = productOfCampaign(
        { ...product, status: productStatus },
        { ...campaign, status: campaignStatus },
      );

      expect(combined.status).toBe(expected);
    },
  );

  it("has a version and a time that move on with either row", async () => {
    const [campaign, product] = await Promise.all([readCampaign(), readProduct()]);
    const before = productOfCampaign(product, campaign);

    const changedCampaign = await campaigns().updateIfUnchanged(campaign, { icp: "Studios" });
    const changedProduct = await products().updateIfUnchanged(product, { name: "Renamed" });
    assert(changedCampaign !== null && changedProduct !== null);
    const changed = [
      productOfCampaign(product, changedCampaign),
      productOfCampaign(changedProduct, campaign),
    ];

    for (const after of changed) {
      expect(after.version).toBe(before.version + 1);
      expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    }

    expect(changed[0]).toMatchObject({ id: "p_1", campaignId: "p_1", icp: "Studios", name: "p_1" });
  });
});

describe("places for campaigns on D1", () => {
  const NEW: NewCampaign = {
    name: "Dental",
    icp: "Dentists",
    exclusions: ["agency"],
    keywords: ["missed calls"],
    keywordSuggestions: ["phone rings all day"],
    targetCompanySizes: ["1-10"],
    targetCompanyTypes: ["Private company"],
    targetIndustries: ["Healthcare"],
    targetLocations: ["Germany"],
    targetTitles: ["Dentist"],
  };
  const ROOM: CampaignRoom = { activeLimit: 2, limit: 3, otherNames: ["Main campaign"] };

  async function setUp(data: Prisma.ProductUncheckedUpdateInput = { status: "ready" }) {
    await d1.client.product.update({ where: { id: "p_1" }, data });
  }

  async function countOf(where: Prisma.CampaignWhereInput = {}): Promise<number> {
    return d1.client.campaign.count({ where: { productId: "p_1", ...where } });
  }

  it("creates a campaign with its settings, and with the goal, signals, mode, tone, voice and pain points of the first one", async () => {
    await setUp();
    const inherited = {
      campaignGoal: "Book a call",
      messageMode: MessageMode.template,
      painPoints: ["phones ring all day"],
      tone: "direct",
      trackedEvents: [BuyingEvent.funding],
      voice: "Short",
    };
    await d1.client.campaign.update({ where: { id: "p_1" }, data: inherited });

    const created = await campaigns().createIfRoom("p_1", NEW, ROOM);

    assert(created);
    expect(created).toMatchObject({
      ...NEW,
      ...inherited,
      organizationId: "t_1",
      productId: "p_1",
      status: "active",
      version: 0,
    });
    expect(created.updatedAt).toEqual(created.createdAt);
    await expect(
      d1.client.campaign.findFirst({ where: { createdAt: created.createdAt, name: "Dental" } }),
    ).resolves.toEqual(created);
  });

  it.each([
    [1, "paused"],
    [2, "active"],
    [null, "active"],
  ])(
    "with a limit of %s active campaigns creates a second one that is %s",
    async (activeLimit, status) => {
      await setUp();

      await expect(
        campaigns().createIfRoom("p_1", NEW, { ...ROOM, activeLimit }),
      ).resolves.toMatchObject({ status });
    },
  );

  it("creates none at the limit, for a name it did not see, or before the setup is finished", async () => {
    await setUp();
    await expect(campaigns().createIfRoom("p_1", NEW, { ...ROOM, limit: 1 })).resolves.toBeNull();
    await expect(
      campaigns().createIfRoom("p_1", NEW, { ...ROOM, otherNames: ["Older name"] }),
    ).resolves.toBeNull();
    await expect(campaigns().createIfRoom("p_none", NEW, ROOM)).resolves.toBeNull();

    for (const unfinished of [{ status: "building" }, { onboardingStep: "payment" }] as const) {
      await setUp({ onboardingStep: null, status: "ready", ...unfinished });
      await expect(campaigns().createIfRoom("p_1", NEW, ROOM)).resolves.toBeNull();
    }

    await expect(countOf()).resolves.toBe(1);
    await setUp({ onboardingStep: null, status: "ready" });
    await expect(
      campaigns().createIfRoom("p_1", NEW, { ...ROOM, limit: null }),
    ).resolves.not.toBeNull();
  });

  it("counts only the campaigns of the same product", async () => {
    await setUp();
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_2", "t_2", { status: "ready" });
    await d1.client.campaign.create({
      data: { id: "c_other", name: "Dental", organizationId: "t_2", productId: "p_2" },
    });

    await expect(
      campaigns().createIfRoom("p_1", NEW, { ...ROOM, limit: 2 }),
    ).resolves.toMatchObject({ status: "active" });
  });

  it("resumes a paused campaign only below the limit, and never one that is active", async () => {
    await seedSecondCampaign("c_2", { status: "paused" });
    const paused = await readCampaign("c_2");

    await expect(campaigns().resumeIfRoom(paused, 1)).resolves.toBeNull();
    await expect(readCampaign("c_2")).resolves.toEqual(paused);

    const resumed = await campaigns().resumeIfRoom(paused, 2);
    assert(resumed);
    expect(resumed).toEqual({ ...paused, status: "active", updatedAt: resumed.updatedAt });
    expect(resumed.updatedAt.getTime()).toBeGreaterThan(paused.updatedAt.getTime());
    await expect(readCampaign("c_2")).resolves.toEqual(resumed);

    await expect(campaigns().resumeIfRoom(paused, null)).resolves.toBeNull();
    await expect(readCampaign("c_2")).resolves.toEqual(resumed);
  });

  it("keeps the newer time of a campaign that was changed after it was read", async () => {
    await seedSecondCampaign("c_2", { status: "paused" });
    const seen = await readCampaign("c_2");
    const later = new Date(Date.now() + PROPERTY_TIMEOUT_MS);
    await d1.client.campaign.update({
      where: { id: "c_2" },
      data: { icp: "Meanwhile", updatedAt: later },
    });

    await expect(campaigns().resumeIfRoom(seen, null)).resolves.toMatchObject({
      icp: "Meanwhile",
      status: "active",
      updatedAt: later,
    });
  });

  it("gives the last place to one of several creates and resumes at once", async () => {
    await setUp();
    await seedSecondCampaign("c_2", { status: "paused" });
    await seedSecondCampaign("c_3", { status: "paused" });
    const [second, third] = [await readCampaign("c_2"), await readCampaign("c_3")];
    const room = { ...ROOM, limit: null, otherNames: ["Main campaign", "c_2", "c_3"] };

    await Promise.all([
      campaigns().createIfRoom("p_1", NEW, room),
      campaigns().resumeIfRoom(second, 2),
      campaigns().resumeIfRoom(third, 2),
      campaigns().createIfRoom("p_1", { ...NEW, name: "Vets" }, room),
    ]);

    await expect(countOf({ status: "active" })).resolves.toBe(2);
  });
});
