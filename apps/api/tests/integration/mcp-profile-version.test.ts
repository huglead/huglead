import { type CampaignProduct, prisma } from "@huglead/db";
import fc from "fast-check";
import type { LookupAddress } from "node:dns";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { loadTools } from "../../src/engine/tools/registry.js";
import { callTool } from "../../src/mcp/call-tool.js";
import { campaignService, productService } from "../../src/services/index.js";
import { addCampaign, createProduct, storedProduct } from "../helpers/campaign-product.js";
import {
  answerModel,
  whileNextCampaignIsChanged,
  whileNextProductIsChanged,
} from "../helpers/engine-profile.js";
import { resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";

vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
});

vi.mock("node:dns/promises", () => ({
  lookup: async (): Promise<LookupAddress[]> => [{ address: "203.0.113.10", family: 4 }],
}));

type Change = Parameters<typeof productService.updateOfOrganization>[1];

const ContentSchema = z.tuple([z.object({ text: z.string() })]);
const ListSchema = z.array(z.string()).default([]);
const AnswerSchema = z.looseObject({
  next_step: z.string().min(1),
  profile: z.looseObject({ key_features: ListSchema, keywords: ListSchema }).optional(),
  status: z.string(),
  version: z.string().optional(),
});

const CreatedSchema = z.looseObject({
  campaign_id: z.string(),
  company: z.looseObject({}),
  looks_for: z.looseObject({}),
  version: z.string(),
});

type Answer = z.output<typeof AnswerSchema>;

const RIVAL = {
  name: "Rival",
  domain: "rival.example",
  linkedinUrl: null,
  logoUrl: null,
  xHandle: "rivalhq",
};
const RIVAL_PAGE = "https://linkedin.com/company/rival";
const TYPED = { ...RIVAL, name: "Typed", domain: "typed.example", xHandle: null };
const LISTS = [
  ["key_features", "keyFeatures"],
  ["pain_points", "painPoints"],
  ["keywords", "keywords"],
  ["target_titles", "targetTitles"],
] as const;
const REFUSED = {
  status: "changed_meanwhile",
  version: expect.any(String),
  next_step: expect.stringMatching(/^Nothing was changed.*as it is now.*again on top.*`version`/u),
};

const tools = new Map((await loadTools()).map((tool) => [tool.name, tool]));

let organization: OrganizationRoster;
let first: CampaignProduct;

async function ask(name: string, input: Record<string, unknown> = {}): Promise<Answer> {
  const tool = tools.get(name);

  if (tool === undefined) {
    throw new Error(`There is no tool named ${name}`);
  }

  const user = { ...organization.owner, emailVerified: true, name: "Roster User" };
  const { content, isError } = await callTool(tool, { ipAddress: "203.0.113.10", user }, input);
  const [{ text }] = ContentSchema.parse(content);
  expect([name, isError, text]).toEqual([name, undefined, expect.any(String)]);

  return AnswerSchema.parse(JSON.parse(text));
}

async function personSaves(changes: Change): Promise<void> {
  await productService.updateOfOrganization(organization.organizationId, changes);
}

async function seedProduct(): Promise<CampaignProduct> {
  return createProduct({
    organizationId: organization.organizationId,
    name: "Acme",
    url: "https://acme.example",
    description: "Reminds late payers",
    offer: "Chases late invoices",
    icp: "Small design studios",
    competitors: [RIVAL],
    keyFeatures: ["old"],
    painPoints: ["old"],
    exclusions: [],
    keywords: ["old"],
    targetTitles: ["old"],
    status: "ready",
  });
}

async function stored({ campaignId }: CampaignProduct = first): Promise<CampaignProduct> {
  return storedProduct(first.id, campaignId);
}

beforeEach(async () => {
  installFetchRoutes();
  await resetEngine();
  organization = await seedPaidOrganization();
  first = await seedProduct();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("an assistant that changes a profile somebody else changed since (integration)", () => {
  it.each(LISTS)(
    "keeps what a person added to %s, and saves on top of it the second time",
    async (field, column) => {
      const { version } = await ask("get_product");
      const typed = ["old", "typed by a person"];
      await personSaves({ [column]: typed });

      const refused = await ask("update_product", { [field]: ["old", "agent"], version });

      expect(refused).toMatchObject({ ...REFUSED, profile: { [field]: typed } });
      expect(refused.version).not.toBe(version);
      await expect(stored()).resolves.toMatchObject({ [column]: typed });

      const all = [...typed, "agent"];
      await expect(
        ask("update_product", { [field]: all, version: refused.version }),
      ).resolves.toMatchObject({ status: "ready", profile: { [field]: all } });
      await expect(stored()).resolves.toMatchObject({ [column]: all });
    },
  );

  it("keeps a competitor a person added", async () => {
    const { version } = await ask("get_product");
    await personSaves({ competitors: [RIVAL, TYPED] });

    await expect(
      ask("update_product", { competitors: [{ name: "Rival" }, { name: "Agent" }], version }),
    ).resolves.toMatchObject({
      ...REFUSED,
      profile: { competitors: [{ name: "Rival" }, { name: "Typed" }] },
    });
    await expect(stored()).resolves.toMatchObject({ competitors: [RIVAL, TYPED] });
  });

  it("goes on from the version of its own last answer, whichever tool gave it", async () => {
    const answers = [
      await ask("get_product"),
      await ask("set_product", { website: "acme.example" }),
      await ask("update_tracking", { remove_phrases: ["never watched"] }),
    ];
    const versions = new Set(answers.map(({ version }) => version));
    expect([...versions]).toEqual([expect.any(String)]);

    let [version] = versions;

    for (const offer of ["Collects money", "Collects money faster"]) {
      const answer = await ask("update_product", { offer, version });
      expect(answer).toMatchObject({ status: "ready", profile: { offer } });
      version = answer.version;
    }

    await expect(ask("get_product")).resolves.toMatchObject({ version });
  });

  it("still replaces a list as before when it sends no version", async () => {
    await ask("get_product");
    await personSaves({ keywords: ["old", "typed by a person"] });

    await expect(ask("update_product", { keywords: ["old", "agent"] })).resolves.toMatchObject({
      status: "ready",
      version: expect.any(String),
    });
    await expect(stored()).resolves.toMatchObject({ keywords: ["old", "agent"] });
  });

  it.each([["of-something-else"], [""], [7], [null], [{ product: 1 }]])(
    "is shown the current profile when it sends %j as the version",
    async (version) => {
      await expect(ask("update_product", { keywords: ["agent"], version })).resolves.toMatchObject({
        ...REFUSED,
        profile: { keywords: ["old"] },
      });
      await expect(stored()).resolves.toEqual(first);
    },
  );
});

describe("a save that lands while an assistant's change is stored (integration)", () => {
  it("makes the version outdated, and is kept", async () => {
    const { version } = await ask("get_product");
    whileNextCampaignIsChanged(async () => personSaves({ keywords: ["old", "typed"] }));

    await expect(
      ask("update_product", { keywords: ["old", "agent"], version }),
    ).resolves.toMatchObject({ ...REFUSED, profile: { keywords: ["old", "typed"] } });
    await expect(stored()).resolves.toMatchObject({ keywords: ["old", "typed"] });
  });

  it("is read again without a version, so what the assistant left out is kept", async () => {
    whileNextProductIsChanged(async () =>
      personSaves({ competitors: [{ ...RIVAL, linkedinUrl: RIVAL_PAGE }] }),
    );

    await expect(
      ask("update_product", { competitors: [{ name: "Rival" }, { name: "Agent" }] }),
    ).resolves.toMatchObject({
      status: "ready",
      profile: { competitors: [{ linkedin_url: RIVAL_PAGE, x_handle: "rivalhq" }, {}] },
    });
    await expect(stored()).resolves.toMatchObject({
      competitors: [{ ...RIVAL, linkedinUrl: RIVAL_PAGE }, { name: "Agent" }],
    });
  });
});

describe("the versions of several campaigns (integration)", () => {
  let second: CampaignProduct;

  async function versionOf(campaign?: CampaignProduct) {
    return (await ask("get_product", campaign && { campaign_id: campaign.campaignId })).version;
  }

  async function personSavesCampaign(
    { campaignId }: CampaignProduct,
    keywords: string[],
  ): Promise<void> {
    await campaignService.update(organization.organizationId, campaignId, { keywords });
  }

  beforeEach(async () => {
    second = await addCampaign(first, { keywords: ["dental billing"], name: "Dental clinics" });
  });

  it("belong to one campaign each, also while both were never changed", async () => {
    const { campaignId: campaign_id } = second;
    expect(second.rows.campaign.version).toBe(first.rows.campaign.version);

    for (const version of [await versionOf(first), await versionOf()]) {
      const refused = await ask("update_product", { campaign_id, keywords: ["agent"], version });

      expect(refused).toMatchObject({
        ...REFUSED,
        campaign: { campaign_id },
        profile: { keywords: ["dental billing"] },
        version: await versionOf(second),
      });
      await expect(stored(second)).resolves.toEqual(second);
    }

    await expect(
      ask("update_product", {
        campaign_id,
        keywords: ["agent"],
        version: await versionOf(second),
      }),
    ).resolves.toMatchObject({ status: "ready", profile: { keywords: ["agent"] } });
  });

  it("are outdated by a change to that campaign or the company, and by no other", async () => {
    const { campaignId: campaign_id } = second;
    const change = { campaign_id, keywords: ["dental billing", "agent"] };
    const version = await versionOf(second);
    await personSavesCampaign(second, ["dental billing", "typed"]);
    const refused = await ask("update_product", { ...change, version });
    expect(refused).toMatchObject({
      ...REFUSED,
      profile: { keywords: ["dental billing", "typed"] },
    });

    await personSaves({ keyFeatures: ["old", "typed"] });
    const again = await ask("update_product", { ...change, version: refused.version });
    expect(again).toMatchObject({ ...REFUSED, profile: { key_features: ["old", "typed"] } });

    await personSavesCampaign(first, ["old", "typed"]);
    await expect(
      ask("update_product", { ...change, version: again.version }),
    ).resolves.toMatchObject({ status: "ready" });
  });

  it("let a company field through whatever happened to a campaign", async () => {
    const version = await versionOf();
    await personSavesCampaign(first, ["old", "typed"]);
    whileNextProductIsChanged(async () => personSavesCampaign(first, ["old", "typed", "again"]));

    await expect(
      ask("update_product", { key_features: ["old", "agent"], version }),
    ).resolves.toMatchObject({ status: "ready", profile: { key_features: ["old", "agent"] } });
    await expect(stored()).resolves.toMatchObject({
      keyFeatures: ["old", "agent"],
      keywords: ["old", "typed", "again"],
    });
  });

  it("refuse a company field when a person changed the company", async () => {
    const version = await versionOf();
    await personSaves({ keyFeatures: ["old", "typed"] });

    await expect(
      ask("update_product", { key_features: ["old", "agent"], version }),
    ).resolves.toMatchObject({
      ...REFUSED,
      profile: { key_features: ["old", "typed"] },
      version: await versionOf(),
    });
    await expect(stored()).resolves.toMatchObject({ keyFeatures: ["old", "typed"] });
  });

  it("come with a new campaign, together with everything they stand for", async () => {
    answerModel({});
    const created = CreatedSchema.parse(
      await ask("create_campaign", { name: "Vets", ideal_customer: "Vets" }),
    );
    const { campaign_id, company, looks_for: looksFor, version } = created;
    const current = await ask("get_product", { campaign_id });

    expect({ ...company, ...looksFor }).toEqual(current.profile);
    expect(version).toBe(current.version);

    await personSaves({ keyFeatures: ["old", "typed"] });
    await expect(
      ask("update_product", { campaign_id, key_features: ["old", "agent"], version }),
    ).resolves.toMatchObject({ ...REFUSED, profile: { key_features: ["old", "typed"] } });
  });
});

describe("a person and an assistant that change the same lists in turn (integration)", () => {
  const PLACES = [
    { campaign: null, field: "key_features", list: "company" },
    { campaign: 0, field: "key_features", list: "company" },
    { campaign: 0, field: "keywords", list: "first" },
    { campaign: 1, field: "keywords", list: "second" },
  ] as const;

  const step = fc.record({
    adds: fc.boolean(),
    byAssistant: fc.boolean(),
    place: fc.constantFrom(...PLACES),
  });

  it("never lose an entry that neither of them removed", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 6 }), async (steps) => {
        organization = await seedPaidOrganization();
        first = await seedProduct();
        const second = await addCampaign(first, { keywords: ["old"] });
        const idOf = { null: undefined, 0: first.campaignId, 1: second.campaignId };
        const lastAnswers = new Map<number | null, Answer>();
        let lists = { company: ["old"], first: ["old"], second: ["old"] };

        for (const campaign of [null, 0, 1] as const) {
          lastAnswers.set(campaign, await ask("get_product", { campaign_id: idOf[`${campaign}`] }));
        }

        for (const [index, { adds, byAssistant, place }] of steps.entries()) {
          const { campaign, field, list } = place;
          const campaign_id = idOf[`${campaign}`];
          const entry = `entry ${String(index)}`;
          const seen = byAssistant
            ? (lastAnswers.get(campaign)?.profile?.[field] ?? [])
            : lists[list];
          const [removed] = seen;
          const changed = adds ? [...seen, entry] : seen.slice(1);

          if (byAssistant) {
            const version = lastAnswers.get(campaign)?.version;
            const answer = await ask("update_product", { campaign_id, [field]: changed, version });
            lastAnswers.set(campaign, answer);

            if (answer.status === "changed_meanwhile") {
              continue;
            }
          } else {
            await productService.updateOfOrganization(
              organization.organizationId,
              field === "keywords" ? { keywords: changed } : { keyFeatures: changed },
              { campaignId: campaign_id },
            );
          }

          lists = {
            ...lists,
            [list]: adds ? [...lists[list], entry] : lists[list].filter((kept) => kept !== removed),
          };
          const [ofFirst, ofSecond] = [await stored(first), await stored(second)];
          expect({
            company: ofFirst.keyFeatures,
            first: ofFirst.keywords,
            second: ofSecond.keywords,
          }).toEqual(lists);
        }
      }),
      { numRuns: 8 },
    );
  });
});
