import { MessageChannel } from "@huglead/storage-values";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { CampaignRepository } from "../../src/repositories/campaign.repository.js";
import {
  MessageTemplateRepository,
  type MessageTemplateCreate,
} from "../../src/repositories/message-template.repository.js";
import { seedOrganization, seedProduct } from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const PROPERTY_TIMEOUT_MS = 60_000;

const EDIT = {
  campaignId: "p_1",
  channel: "direct",
  instructions: "Be brief",
  text: "Edited direct",
} as const;

const OWN = { fixedSubject: "A question", fixedText: "Hi there" };

const OTHER: MessageTemplateCreate = {
  campaignId: "p_2",
  channel: "direct",
  instructions: "",
  productId: "p_2",
  organizationId: "t_2",
  text: "Other product",
};

const SECOND = { campaignId: "c_2", text: "Second campaign" };

function templates(): MessageTemplateRepository {
  return new MessageTemplateRepository(d1.client);
}

function template(data: Partial<MessageTemplateCreate> = {}): MessageTemplateCreate {
  return {
    campaignId: "p_1",
    channel: "direct",
    instructions: "",
    productId: "p_1",
    organizationId: "t_1",
    text: "First direct",
    ...data,
  };
}

async function seedSecondCampaign(id = "c_2"): Promise<void> {
  await d1.client.campaign.create({
    data: { id, name: id, organizationId: "t_1", productId: "p_1" },
  });
}

beforeEach(async () => {
  await seedOrganization(d1.client, "t_1");
  await seedProduct(d1.client, "p_1", "t_1", { status: "ready" });
  await seedOrganization(d1.client, "t_2");
  await seedProduct(d1.client, "p_2", "t_2");
});

describe("MessageTemplateRepository on D1", () => {
  it("keeps the first text of a channel and adds only the missing ones", async () => {
    await templates().createMissing([template()]);
    await templates().createMissing([
      template({ text: "Second direct" }),
      template({ channel: "email", text: "First email", instructions: "Say hello" }),
      OTHER,
    ]);

    await expect(templates().listByCampaignId("p_1")).resolves.toMatchObject([
      { ...template(), version: 1 },
      { channel: "email", text: "First email", instructions: "Say hello", version: 1 },
    ]);
  });

  it("lists the templates of every campaign of an organization, and of no other one", async () => {
    await seedSecondCampaign();
    await templates().createMissing([template(), template(SECOND), OTHER]);

    const listed = await templates().listByOrganizationId("t_1");
    expect(listed.map(({ campaignId, text }) => [campaignId, text]).toSorted()).toEqual([
      ["c_2", "Second campaign"],
      ["p_1", "First direct"],
    ]);
  });

  it("saves the founder's text for every channel of one campaign, without a new version", async () => {
    await seedSecondCampaign();
    await expect(templates().saveFixedText("p_1", OWN)).resolves.toBe(false);
    await templates().createMissing([
      template(),
      template({ channel: "email" }),
      template(SECOND),
      OTHER,
    ]);

    await expect(templates().saveFixedText("p_1", OWN)).resolves.toBe(true);

    await expect(templates().listByCampaignId("p_1")).resolves.toMatchObject([
      { channel: "direct", ...OWN, version: 1 },
      { channel: "email", ...OWN, version: 1 },
    ]);
    await expect(templates().listByCampaignId("c_2")).resolves.toMatchObject([{ fixedText: null }]);
    await expect(templates().listByCampaignId("p_2")).resolves.toMatchObject([{ fixedText: null }]);
  });

  it.each([
    [{ fixedText: "Newer words" }, { fixedSubject: "A question", fixedText: "Newer words" }],
    [{ fixedSubject: "Newer" }, { fixedSubject: "Newer", fixedText: "Hi there" }],
    [{ fixedSubject: null }, { fixedSubject: null, fixedText: "Hi there" }],
  ])("saves only %j of the founder's template, and keeps the rest", async (changes, expected) => {
    await templates().createMissing([template(), template({ channel: "email" })]);
    await templates().saveFixedText("p_1", OWN);

    await expect(templates().saveFixedText("p_1", changes)).resolves.toBe(true);

    await expect(templates().listByCampaignId("p_1")).resolves.toMatchObject([
      { channel: "direct", ...expected, version: 1 },
      { channel: "email", ...expected, version: 1 },
    ]);
  });

  it("deletes the templates of one campaign only, and none with the founder's own text", async () => {
    await seedSecondCampaign();
    await templates().createMissing([template(), template(SECOND), OTHER]);

    await templates().deleteWithoutFixedText("p_1");

    await expect(templates().listByCampaignId("p_1")).resolves.toEqual([]);
    await expect(templates().listByCampaignId("c_2")).resolves.toHaveLength(1);

    await templates().saveFixedText("p_2", OWN);
    await templates().deleteWithoutFixedText("p_2");
    await expect(templates().listByCampaignId("p_2")).resolves.toHaveLength(1);
  });

  it("creates more templates than one statement can bind", async () => {
    const many = Array.from({ length: 13 }, (_, index) => ({
      campaignId: `p_many_${String(index)}`,
      organizationId: `t_many_${String(index)}`,
      productId: `p_many_${String(index)}`,
    }));

    for (const { organizationId, productId } of many) {
      await seedOrganization(d1.client, organizationId);
      await seedProduct(d1.client, productId, organizationId);
    }

    await templates().createMissing(many.map((owner) => template(owner)));

    await expect(d1.client.messageTemplate.count()).resolves.toBe(13);
  });

  it("changes a template only from the version the caller read, one version at a time", async () => {
    await seedSecondCampaign();
    await templates().createMissing([
      template(),
      template({ channel: "email", text: "First email" }),
      template(SECOND),
    ]);

    await expect(templates().updateIfVersion({ ...EDIT, version: 1 })).resolves.toBe(true);
    await expect(
      templates().updateIfVersion({ ...EDIT, text: "From an old version", version: 1 }),
    ).resolves.toBe(false);

    await expect(templates().listByCampaignId("p_1")).resolves.toMatchObject([
      { ...EDIT, version: 2 },
      { text: "First email", version: 1 },
    ]);
    await expect(templates().listByCampaignId("c_2")).resolves.toMatchObject([
      { text: "Second campaign", version: 1 },
    ]);
  });
});

describe("templates that name no campaign on D1", () => {
  async function insertAsOldApi(texts: Partial<Record<MessageChannel, string>>): Promise<void> {
    for (const [channel, text] of Object.entries(texts)) {
      await d1.client.$executeRaw`
        INSERT INTO "message_template" (
          "id", "organizationId", "productId", "channel", "text", "instructions", "createdAt",
          "updatedAt"
        )
        VALUES (${crypto.randomUUID()}, 't_1', 'p_1', ${channel}, ${text}, '', ${new Date()}, ${new Date()})
        ON CONFLICT DO NOTHING
      `;
    }
  }

  it("end up once on the first campaign and replace none", async () => {
    await seedSecondCampaign();
    await templates().createMissing([template()]);
    await templates().updateIfVersion({ ...EDIT, version: 1 });
    const kept = await templates().listByCampaignId("p_1");

    await insertAsOldApi({ direct: "Default", email: "New email" });
    await insertAsOldApi({ direct: "Default", email: "Newer email" });

    await expect(templates().listByOrganizationId("t_1")).resolves.toEqual([
      ...kept,
      expect.objectContaining({ campaignId: "p_1", channel: "email", text: "New email" }),
    ]);
  });
});

describe("the templates of a new campaign on D1", () => {
  const NEW = {
    exclusions: [],
    icp: "",
    keywords: [],
    keywordSuggestions: [],
    targetCompanySizes: [],
    targetCompanyTypes: [],
    targetIndustries: [],
    targetLocations: [],
    targetTitles: [],
  };
  const ways = {
    createIfRoom: async (name: string) =>
      new CampaignRepository(d1.client).createIfRoom(
        "p_1",
        { ...NEW, name },
        { activeLimit: null, limit: null, otherNames: await namesOfOthers() },
      ),
    insert: seedSecondCampaign,
  };

  async function namesOfOthers(): Promise<string[]> {
    const others = await d1.client.campaign.findMany({ where: { productId: "p_1" } });
    return others.map(({ name }) => name);
  }

  async function contentOf(campaignId: string) {
    const found = await templates().listByCampaignId(campaignId);
    return found.map(({ campaignId: _campaignId, id: _id, ...content }) => content);
  }

  it(
    "are a copy of the first campaign's, for every channel it has and whichever way it was created",
    async () => {
      let index = 0;
      const step = fc.record({
        text: fc.string({ unit: "binary", maxLength: 30 }),
        way: fc.constantFrom("createIfRoom" as const, "insert" as const),
      });

      await fc.assert(
        fc.asyncProperty(
          fc.subarray(Object.values(MessageChannel)),
          fc.array(step, { minLength: 1, maxLength: 3 }),
          async (channels, steps) => {
            await d1.client.messageTemplate.deleteMany();
            await templates().createMissing(channels.map((channel) => template({ channel })));
            await templates().saveFixedText("p_1", OWN);
            const copies = new Map<string, Awaited<ReturnType<typeof contentOf>>>();

            for (const [version, { text, way }] of steps.entries()) {
              const name = `c_any_${String(index++)}`;
              await ways[way](name);
              const { id } = await d1.client.campaign.findFirstOrThrow({ where: { name } });
              copies.set(id, await contentOf("p_1"));

              for (const channel of channels) {
                await templates().updateIfVersion({ ...EDIT, channel, text, version: version + 1 });
              }
            }

            for (const [id, copied] of copies) {
              expect(copied.map(({ channel }) => channel)).toEqual(channels.toSorted());
              await expect(contentOf(id)).resolves.toEqual(copied);
            }
          },
        ),
        { numRuns: 15 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});
