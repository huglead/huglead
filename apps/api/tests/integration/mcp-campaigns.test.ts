import { type CampaignProduct, CampaignStatus, type Prisma } from "@huglead/db";
import { limits, productLimits, time } from "@huglead/shared/constants";
import type { LookupAddress } from "node:dns";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import type { licenseState } from "../../src/lib/license.js";
import {
  addCampaign,
  changeProduct,
  createProduct,
  storedProduct,
} from "../helpers/campaign-product.js";
import { jobDelays, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { seedLead, seedTemplates } from "../helpers/engine-leads.js";
import {
  acmeTargets,
  acmeWords,
  answerBrands,
  answerModel,
  vendorFailure,
  whileNextCampaignIsChanged,
} from "../helpers/engine-profile.js";
import { phraseQuery, resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import type { SessionTestUser } from "../helpers/session-client.js";

type License = Awaited<ReturnType<typeof licenseState>>;
type Answer = Record<string, unknown>;

const { license } = vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";

  return { license: { read: vi.fn<typeof licenseState>() } };
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("paid"));

vi.mock("../../src/lib/license.js", () => ({ licenseState: license.read }));

vi.mock("node:dns/promises", () => ({
  lookup: async (): Promise<LookupAddress[]> => [{ address: "203.0.113.10", family: 4 }],
}));

const { prisma, repositories } = await import("@huglead/db");
const { loadTools } = await import("../../src/engine/tools/registry.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");
const { engineConstants } = await import("../../src/engine/constants.js");
const { callTool } = await import("../../src/mcp/call-tool.js");
const { campaignService } = await import("../../src/services/index.js");

const ContentSchema = z.tuple([z.object({ text: z.string() })]);
const AnswerSchema = z.looseObject({ next_step: z.string().min(1) });
const ReportSchema = z.object({
  by_campaign: z.array(z.looseObject({ campaign_id: z.string() })),
  next_step: z.string(),
});

const RIVAL = {
  name: "Rival",
  domain: "rival.example",
  linkedinUrl: null,
  logoUrl: null,
  xHandle: "rivalhq",
};
const RIVAL_FOLLOWERS = {
  source: "x",
  kind: "engaging",
  spec: { type: "followers", domain: "rival.example", xHandle: "rivalhq" },
} as const;
const DENTISTS = "Owners of small dental clinics";
const CREATE = { name: "Dental clinics", ideal_customer: DENTISTS };
const CAMPAIGN_FIELDS: Array<[string, unknown]> = [
  ["ideal_customer", "Vets"],
  ["target_titles", []],
  ["target_industries", ["Software"]],
  ["target_locations", ["Germany"]],
  ["target_company_types", ["Private company"]],
  ["target_company_sizes", ["1-10"]],
  ["exclusions", []],
  ["keywords", ["late payers"]],
  ["tracked_events", []],
  ["campaign_goal", "conversations"],
  ["tone", "direct"],
  ["voice", "Calm"],
  ["pain_points", ["nobody pays"]],
];
const WITHOUT_LICENSE: License[] = [
  { status: "missing" },
  { status: "expired", expiresOn: "2026-03-01" },
  { status: "invalid", expiresOn: null },
];
const CHANGED_MEANWHILE = {
  isError: true,
  text: expect.stringMatching(/nothing was saved\. Call get_started/u),
};
const DENTAL_SEARCH = 'the search of "Dental clinics"';
const NO_COUNTS = { found: 0, contacted: 0, replied: 0, meetings: 0, won: 0, rejected: 0 };

const tools = new Map((await loadTools()).map((tool) => [tool.name, tool]));

let organization: OrganizationRoster;
let first: CampaignProduct;

async function reply(
  name: string,
  input: Answer = {},
  { email, id }: SessionTestUser = organization.owner,
) {
  const tool = tools.get(name);

  if (tool === undefined) {
    throw new Error(`There is no tool named ${name}`);
  }

  const user = { email, emailVerified: true, id, name: "Roster User" };
  const { content, isError } = await callTool(tool, { ipAddress: "203.0.113.10", user }, input);
  return { isError, text: ContentSchema.parse(content)[0].text };
}

async function ask(name: string, input: Answer = {}): Promise<Answer & { next_step: string }> {
  const { isError, text } = await reply(name, input);
  expect([name, isError, text]).toEqual([name, undefined, expect.any(String)]);

  return AnswerSchema.parse(JSON.parse(text));
}

async function addSecond(
  data: Partial<Prisma.CampaignUncheckedCreateInput> = {},
): Promise<CampaignProduct> {
  return addCampaign(first, { icp: DENTISTS, name: "Dental clinics", ...data });
}

async function start(campaign: CampaignProduct, phrase: string): Promise<string> {
  const { query } = await subscribeProduct(phraseQuery(campaign, phrase));
  const { oldPlanAfterMs } = engineConstants.campaignStarts;
  await prisma.productQuery.updateMany({
    where: { campaignId: campaign.campaignId },
    data: { createdAt: new Date(Date.now() - oldPlanAfterMs - time.ONE_MINUTE) },
  });

  return query.id;
}

async function rows() {
  const where = { productId: first.id };

  return {
    campaigns: await prisma.campaign.findMany({ where, orderBy: { id: "asc" } }),
    product: await prisma.product.findUniqueOrThrow({ where: { id: first.id } }),
    searches: await prisma.productQuery.findMany({ where, orderBy: { id: "asc" } }),
    templates: await prisma.messageTemplate.findMany({ where, orderBy: { id: "asc" } }),
  };
}

async function expectNothingChanged<T>(work: () => Promise<T>): Promise<T> {
  const before = await rows();
  sentJobs.length = 0;

  const result = await work();

  await expect(rows()).resolves.toEqual(before);
  expect(sentJobs).toEqual([]);
  return result;
}

async function phrasesOf({ campaignId }: CampaignProduct): Promise<string[]> {
  const live = await prisma.productQuery.findMany({
    where: { campaignId, droppedAt: null },
    include: { query: true },
  });
  const phrases = live.map(({ query }) =>
    z.object({ phrase: z.string().optional() }).parse(query.spec),
  );

  return [...new Set(phrases.flatMap(({ phrase }) => phrase ?? []))].toSorted();
}

async function changeCampaign(
  { campaignId }: CampaignProduct,
  data: Prisma.CampaignUncheckedUpdateInput,
): Promise<void> {
  await prisma.campaign.update({ where: { id: campaignId }, data });
}

async function setStatus(campaign: CampaignProduct, status: CampaignStatus): Promise<void> {
  await changeCampaign(campaign, { status });
}

function notStarted(search = "the search"): string {
  return `Tell the founder that ${search} is still being set up. It normally starts within 10 minutes of the last change, and Huglead tries again by itself when that fails. Call list_leads again in 10 minutes.`;
}

function listed({ campaignId, icp, rows: { campaign } }: CampaignProduct) {
  return {
    campaign_id: campaignId,
    name: campaign.name,
    status: campaign.status,
    ideal_customer: icp,
  };
}

beforeEach(async () => {
  license.read.mockReset().mockResolvedValue({ status: "missing" });
  installFetchRoutes();
  await resetEngine();
  organization = await seedPaidOrganization();
  first = await createProduct({
    organizationId: organization.organizationId,
    name: "Acme",
    url: "https://acme.example",
    description: "Reminds late payers",
    offer: "Chases late invoices",
    icp: "Small design studios",
    voice: "Friendly",
    campaignGoal: "meetings",
    competitors: [RIVAL],
    painPoints: ["clients pay late"],
    exclusions: ["students"],
    targetTitles: ["Studio owner"],
    status: "ready",
  });
  sentJobs.length = 0;
});

afterEach(async () => {
  await settleBackgroundWork();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("an assistant of an organization with one campaign (integration)", () => {
  it.each<[string, Answer]>([
    ["get_product", {}],
    ["update_product", { ideal_customer: "Vets", voice: "Calm" }],
    ["update_tracking", { remove_phrases: ["late payers"], remove_competitors: ["rival.example"] }],
    ["list_leads", {}],
    ["get_report", {}],
  ])("gets the same answer from %s whether it names the campaign or not", async (name, input) => {
    await start(first, "late payers");
    await seedLead(first, { lead: { status: "ready" } });

    const answer = await ask(name, input);

    expect(answer).not.toHaveProperty("campaign");
    expect(answer).not.toHaveProperty("campaigns");
    expect(answer).not.toHaveProperty("by_campaign");
    expect(answer.status).not.toBe("which_campaign");

    if (name !== "update_tracking") {
      await expect(ask(name, { ...input, campaign_id: first.campaignId })).resolves.toEqual({
        ...answer,
        ...(name === "update_product" ? { version: expect.any(String) } : {}),
      });
    }
  });

  it("reads no campaign on a lead", async () => {
    const { id } = await seedLead(first, { lead: { status: "ready" } });

    const { leads } = await ask("list_leads");

    expect(leads).toEqual([expect.not.objectContaining({ campaign: expect.anything() })]);
    await expect(ask("get_lead", { lead_id: id })).resolves.not.toHaveProperty("campaign");
  });
});

describe("an assistant that names no campaign when there are several (integration)", () => {
  let second: CampaignProduct;

  beforeEach(async () => {
    second = await addSecond({ keywords: ["dental billing"], targetTitles: ["Dentist"] });
  });

  it("reads what all of them share, and the list of them", async () => {
    await seedLead(first, { lead: { status: "won" } });
    await seedLead(second, { lead: { status: "ready" } });
    await seedLead(second, { lead: { status: "contacted" } });
    await seedLead(second, { lead: { status: "rejected" } });
    const { query } = await subscribeProduct({ ...RIVAL_FOLLOWERS, product: second });
    await seedLead(second, {
      grade: { countedAt: new Date(), queryId: query.id },
      lead: { status: "replied" },
    });

    const answer = await ask("get_product");

    expect(answer).toEqual({
      status: "ready",
      product_id: first.id,
      website: "https://acme.example",
      version: expect.any(String),
      profile: {
        name: "Acme",
        industry: null,
        description: "Reminds late payers",
        key_features: [],
        social_proof: [],
        offer: "Chases late invoices",
        competitors: [
          { name: "Rival", domain: "rival.example", linkedin_url: null, x_handle: "rivalhq" },
        ],
      },
      own_accounts: expect.objectContaining({ confirmed: [] }),
      watching: {
        competitors: [{ name: "Rival", domain: "rival.example", leads_found: 1, watched: true }],
      },
      campaigns: [
        { ...listed(first), name: "Main campaign", leads_found: 1 },
        { ...listed(second), leads_found: 3 },
      ],
      next_step: expect.stringMatching(
        /get_product with a campaign_id.*pain points, tone and phrases/u,
      ),
    });
    await expect(ask("set_product", { website: "acme.example" })).resolves.toEqual(answer);
  });

  it.each(CAMPAIGN_FIELDS)(
    "is asked which one is meant when it changes %s, and changes nothing",
    async (field, value) => {
      const answer = await expectNothingChanged(async () =>
        ask("update_product", { [field]: value, offer: "Collects money" }),
      );

      expect(answer).toEqual({
        status: "which_campaign",
        campaigns: [listed(first), listed(second)],
        next_step: expect.stringMatching(/Nothing was changed.*Ask the founder.*campaign_id/u),
      });
    },
  );

  it("changes what all of them share, and no campaign", async () => {
    const answer = await ask("update_product", {
      offer: "Collects money",
      key_features: ["Reminders"],
    });

    expect(answer).toMatchObject({
      status: "ready",
      profile: { offer: "Collects money", key_features: ["Reminders"] },
      campaigns: [{ campaign_id: first.id }, { campaign_id: second.campaignId }],
      next_step: expect.stringMatching(/^Show the founder the changed profile.*every active/u),
    });
    expect(answer.profile).not.toHaveProperty("ideal_customer");
    await expect(storedProduct(first.id)).resolves.toMatchObject({
      offer: "Collects money",
      rows: { campaign: first.rows.campaign },
    });
    await expect(storedProduct(first.id, second.campaignId)).resolves.toMatchObject({
      offer: "Collects money",
      rows: { campaign: second.rows.campaign },
    });
  });

  it("reads the templates of each of them, and which of them write with their own", async () => {
    await seedTemplates(first);
    await seedTemplates(second, ["reply"]);
    await prisma.messageTemplate.updateMany({
      data: { fixedText: "Do clients pay you late?" },
      where: { campaignId: second.campaignId },
    });

    await expect(ask("get_templates")).resolves.toMatchObject({
      next_step: expect.stringMatching(/^Show the founder the template.*campaign_id/u),
    });

    await changeCampaign(second, { messageMode: "template" });
    const answer = await ask("get_templates");

    expect(answer.products).toEqual([
      {
        product_id: first.id,
        name: "Acme",
        campaigns: [
          {
            campaign_id: first.id,
            name: "Main campaign",
            own_template: null,
            templates: ["reply", "direct", "email"].map((channel) =>
              expect.objectContaining({ channel }),
            ),
          },
          {
            campaign_id: second.campaignId,
            name: "Dental clinics",
            own_template: "Do clients pay you late?",
            templates: [expect.objectContaining({ channel: "reply" })],
          },
        ],
      },
    ]);
    expect(answer.next_step).toMatch(
      /^In "Dental clinics", the founder writes with `own_template`.*In every other campaign: Show.*campaign_id/u,
    );

    await seedTemplates(second);
    await changeCampaign(first, { messageMode: "template" });
    await prisma.messageTemplate.updateMany({ data: { fixedText: "Who chases your invoices?" } });
    const { next_step: allWrite } = await ask("get_templates");
    expect(allWrite).toMatch(/^In "Main campaign" and "Dental clinics", the founder writes/u);
    expect(allWrite).not.toContain("update_template");
  });

  it("hears that the templates of all of them are still missing", async () => {
    await expect(ask("get_templates")).resolves.toMatchObject({
      products: [{ campaigns: [{ templates: [] }, { templates: [] }] }],
      next_step: expect.stringContaining("still being read"),
    });
  });

  it("is asked whose template is meant, and changes none", async () => {
    await seedTemplates(first);
    await seedTemplates(second);

    await expect(
      expectNothingChanged(async () =>
        ask("update_template", { product_id: first.id, channel: "reply", text: "{signal}?" }),
      ),
    ).resolves.toMatchObject({
      status: "which_campaign",
      campaigns: [listed(first), listed(second)],
    });
  });

  it.each<[string, Answer]>([
    ["adds a phrase", { add_phrases: ["late payers"] }],
    ["removes a phrase", { remove_phrases: ["late payers"] }],
    [
      "changes phrases and competitors",
      { add_phrases: ["late payers"], remove_competitors: ["rival.example"] },
    ],
  ])("is asked which one is meant when it %s, and changes nothing", async (_change, input) => {
    await expect(
      expectNothingChanged(async () => ask("update_tracking", input)),
    ).resolves.toMatchObject({
      status: "which_campaign",
      campaigns: [listed(first), listed(second)],
    });
  });

  it("adds and removes competitors for all of them", async () => {
    await start(second, "dental billing");
    sentJobs.length = 0;
    answerBrands({ "newcomer.example": { x: "https://x.com/newcomer" } });

    await expect(
      ask("update_tracking", {
        add_competitors: ["newcomer.example"],
        add_phrases: [],
        remove_competitors: ["rival.example"],
      }),
    ).resolves.toMatchObject({
      watching: { competitors: [{ domain: "newcomer.example", watched: true }] },
      campaigns: [{ campaign_id: first.id }, { campaign_id: second.campaignId }],
    });
    await expect(storedProduct(first.id, second.campaignId)).resolves.toMatchObject({
      competitors: [{ domain: "newcomer.example" }],
    });
    expect(sentJobs).toContainEqual(
      expect.objectContaining({ type: "targeting.settle", campaignId: second.campaignId }),
    );
  });

  it("lists the leads of all of them, each with its campaign", async () => {
    const ofFirst = await seedLead(first, { lead: { status: "ready", topScore: 90 } });
    const ofSecond = await seedLead(second, { lead: { status: "ready", topScore: 80 } });
    const campaigns = {
      [ofFirst.id]: { campaign_id: first.id, name: "Main campaign" },
      [ofSecond.id]: { campaign_id: second.campaignId, name: "Dental clinics" },
    };

    await expect(ask("list_leads")).resolves.toMatchObject({
      leads: Object.entries(campaigns).map(([id, campaign]) => ({ lead_id: id, campaign })),
    });

    for (const [id, campaign] of Object.entries(campaigns)) {
      await expect(ask("get_lead", { lead_id: id })).resolves.toMatchObject({ campaign });
    }
  });

  it("compares them in the report, best first, also one without leads", async () => {
    await addSecond({ name: "Vets", status: "paused" });
    await seedLead(first, { lead: { status: "contacted" } });
    await seedLead(first, { lead: { status: "ready" } });
    await seedLead(second, { lead: { status: "replied" } });

    const report = await ask("get_report");

    expect(ReportSchema.parse(report)).toEqual({
      by_campaign: [
        {
          ...NO_COUNTS,
          campaign_id: second.campaignId,
          name: "Dental clinics",
          found: 1,
          contacted: 1,
          replied: 1,
          reply_rate: 100,
        },
        {
          ...NO_COUNTS,
          campaign_id: first.id,
          name: "Main campaign",
          found: 2,
          contacted: 1,
          reply_rate: 0,
        },
        { ...NO_COUNTS, campaign_id: expect.any(String), name: "Vets", reply_rate: null },
      ],
      next_step: expect.stringMatching(/too early.*Compare the campaigns in by_campaign/u),
    });
    expect(report).toMatchObject({ totals: { found: 3 } });
  });

  it("has nothing to compare in the report before a lead was found", async () => {
    const { by_campaign: campaigns, next_step: nextStep } = await ask("get_report");

    expect(campaigns).toMatchObject([{ found: 0 }, { found: 0 }]);
    expect(nextStep).not.toContain("by_campaign");
  });

  it("sees the campaigns and the leads that are ready in each at the start", async () => {
    await seedLead(second, { lead: { status: "ready" } });
    await seedLead(second, { lead: { status: "won" } });

    await expect(ask("get_started")).resolves.toMatchObject({
      products: [{ product_id: first.id, status: "ready" }],
      campaigns: [
        { campaign_id: first.id, name: "Main campaign", status: "active", leads_ready: 0 },
        {
          campaign_id: second.campaignId,
          name: "Dental clinics",
          status: "active",
          leads_ready: 1,
        },
      ],
      leads_ready: 1,
    });
  });
});

describe("an assistant that names one of several campaigns (integration)", () => {
  let second: CampaignProduct;

  beforeEach(async () => {
    second = await addSecond({ targetTitles: ["Dentist"] });
  });

  it("reads that campaign with its targets and phrases", async () => {
    await start(first, "late payers");
    await start(second, "dental billing");

    for (const [campaign, phrase] of [
      [first, "late payers"],
      [second, "dental billing"],
    ] as const) {
      await expect(ask("get_product", { campaign_id: campaign.campaignId })).resolves.toMatchObject(
        {
          status: "ready",
          product_id: first.id,
          campaign: { campaign_id: campaign.campaignId, name: campaign.rows.campaign.name },
          profile: { ideal_customer: campaign.icp, target_titles: campaign.targetTitles },
          watching: { phrases: [{ phrase }] },
        },
      );
    }
  });

  it("changes that campaign, and what all share, in one call", async () => {
    await expect(
      ask("update_product", {
        campaign_id: second.campaignId,
        ideal_customer: "Vets",
        offer: "Collects money",
        pain_points: ["nobody pays"],
        voice: "Calm",
      }),
    ).resolves.toMatchObject({
      campaign: { campaign_id: second.campaignId },
      profile: {
        ideal_customer: "Vets",
        offer: "Collects money",
        pain_points: ["nobody pays"],
        voice: "Calm",
      },
    });
    await expect(storedProduct(first.id, second.campaignId)).resolves.toMatchObject({
      icp: "Vets",
      offer: "Collects money",
      painPoints: ["nobody pays"],
      voice: "Calm",
    });
    await expect(storedProduct(first.id)).resolves.toMatchObject({
      offer: "Collects money",
      rows: { campaign: first.rows.campaign },
    });
  });

  it("watches a phrase for that campaign only, and a competitor for all", async () => {
    await start(first, "late payers");
    await start(second, "dental billing");
    answerBrands({ "newcomer.example": { x: "https://x.com/newcomer" } });

    await expect(
      ask("update_tracking", {
        campaign_id: second.campaignId,
        add_competitors: ["newcomer.example"],
        add_phrases: ["dentist invoicing"],
        remove_phrases: ["dental billing", "late payers"],
      }),
    ).resolves.toMatchObject({
      campaign: { campaign_id: second.campaignId },
      profile: { competitors: [{ name: "Rival" }, { domain: "newcomer.example" }] },
      skipped: [{ item: "late payers", reason: "not_tracked" }, { item: "newcomer.example" }],
    });

    await expect(phrasesOf(second)).resolves.toEqual(["dentist invoicing"]);
    await expect(phrasesOf(first)).resolves.toEqual(["late payers"]);
  });

  it.each(["active", "paused"] as const)(
    "keeps a phrase as a keyword while the campaign, which is %s, has not started",
    async (status) => {
      const { ITEM_MAX_LENGTH } = productLimits.keywords;
      const long = `${"a".repeat(ITEM_MAX_LENGTH / 2)} ${"b".repeat(ITEM_MAX_LENGTH / 2)}`;
      const known = Array.from({ length: 9 }, (_, index) => `phrase number ${String(index)}`);
      await prisma.campaign.update({
        where: { id: second.campaignId },
        data: { keywords: ["dental billing", ...known], status },
      });

      await expect(
        ask("update_tracking", {
          campaign_id: second.campaignId,
          add_phrases: ["Dentist invoicing", "phrase number 1", "one too many", "???", long],
          remove_phrases: ["Billing dental", "never watched", "!!!"],
        }),
      ).resolves.toMatchObject({
        campaign: { campaign_id: second.campaignId },
        skipped: [
          { item: "never watched", reason: "not_tracked" },
          { item: "!!!", reason: "not_tracked" },
          { item: "???", reason: "not_a_phrase" },
          { item: long, reason: "not_a_phrase" },
          { item: "one too many", reason: "limit_reached" },
        ],
      });

      await expect(storedProduct(first.id, second.campaignId)).resolves.toMatchObject({
        keywords: [...known, "dentist invoicing"],
      });
      await expect(phrasesOf(second)).resolves.toEqual([]);
      expect(sentJobs).toEqual([]);
    },
  );

  it("doesn't touch a campaign that has not started when none of its phrases can change", async () => {
    await expect(
      expectNothingChanged(async () =>
        ask("update_tracking", {
          campaign_id: second.campaignId,
          remove_phrases: ["never watched"],
        }),
      ),
    ).resolves.toMatchObject({ skipped: [{ item: "never watched", reason: "not_tracked" }] });
  });

  it("keeps the keywords somebody saves for a campaign that has not started while it adds one", async () => {
    whileNextCampaignIsChanged(async () =>
      prisma.campaign.update({
        where: { id: second.campaignId },
        data: { keywords: ["dental billing", "missed calls"] },
      }),
    );

    await expect(
      ask("update_tracking", {
        campaign_id: second.campaignId,
        add_phrases: ["dentist invoicing"],
      }),
    ).resolves.toMatchObject({ skipped: [] });

    await expect(storedProduct(first.id, second.campaignId)).resolves.toMatchObject({
      keywords: ["dental billing", "missed calls", "dentist invoicing"],
    });
  });

  it("gives up on a campaign that has not started when it keeps changing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(repositories.campaign, "updateIfUnchanged").mockResolvedValue(null);

    await expect(
      expectNothingChanged(async () =>
        reply("update_tracking", {
          campaign_id: second.campaignId,
          add_phrases: ["dentist invoicing"],
        }),
      ),
    ).resolves.toMatchObject({ isError: true });
  });

  it("lists and counts the leads of that campaign only", async () => {
    const ofFirst = await seedLead(first, { lead: { status: "ready" } });
    await seedLead(first, { lead: { status: "new" } });
    const ofSecond = await seedLead(second, { lead: { status: "ready" } });

    for (const [{ campaignId }, lead, preparing] of [
      [first, ofFirst, 1],
      [second, ofSecond, 0],
    ] as const) {
      await expect(ask("list_leads", { campaign_id: campaignId })).resolves.toMatchObject({
        leads: [{ lead_id: lead.id, campaign: { campaign_id: campaignId } }],
        preparing,
      });
      const report = await ask("get_report", { campaign_id: campaignId });
      expect(report).toMatchObject({
        totals: { found: 1 + preparing },
        by_signal: [{ found: 1 + preparing }],
      });
      expect(report).not.toHaveProperty("by_campaign");
      expect(report.next_step).not.toContain("by_campaign");
    }
  });

  it("hears of the searches of that campaign only when it has few leads", async () => {
    await start(first, "late payers");
    await seedLead(first, { lead: { status: "won" } });

    await expect(ask("list_leads", { campaign_id: second.campaignId })).resolves.toMatchObject({
      status: "no_leads",
      next_step: notStarted(),
    });
    await expect(ask("list_leads", { campaign_id: first.id })).resolves.toMatchObject({
      next_step: expect.stringMatching(/found 1 person so far.*Reddit.*keeps trying\.$/u),
    });
  });
});

describe("an assistant and a campaign that has not started (integration)", () => {
  async function create(): Promise<string> {
    answerModel({});
    const { campaign_id: campaignId } = await ask("create_campaign", CREATE);
    return z.string().parse(campaignId);
  }

  async function resumeUnstarted(): Promise<string> {
    const { campaignId } = await addSecond({ status: "paused" });
    await ask("update_campaign", { campaign_id: campaignId, status: "active" });
    return campaignId;
  }

  async function failHalfway(): Promise<string> {
    const at = new Date(Date.now() - 3 * time.ONE_HOUR);
    const second = await addSecond({ createdAt: at, updatedAt: at });
    await subscribeProduct({ ...RIVAL_FOLLOWERS, product: second }, at);
    return second.campaignId;
  }

  it.each<[string, () => Promise<string>]>([
    ["was just created", create],
    ["is resumed before it ever searched", resumeUnstarted],
    ["could not start and is tried again later", failHalfway],
  ])("hears when to look again for one that %s", async (_state, prepare) => {
    await start(first, "late payers");

    await expect(ask("list_leads", { campaign_id: await prepare() })).resolves.toMatchObject({
      status: "no_leads",
      next_step: notStarted(),
    });
  });

  it("hears it without naming one when nothing else is searched", async () => {
    await start(first, "late payers");
    await setStatus(first, "paused");
    await create();

    for (const name of ["get_started", "list_leads"]) {
      await expect(ask(name), name).resolves.toMatchObject({
        next_step: notStarted(DENTAL_SEARCH),
      });
    }

    const statusChangedAt = new Date(Date.now() - 2 * time.ONE_DAY);
    await seedLead(first, { lead: { status: "ready", statusChangedAt } });
    await expect(ask("list_leads", { days: 1 })).resolves.toMatchObject({
      status: "no_leads",
      next_step: `Tell the founder that nothing is new; earlier leads exist, and list_leads without days and skip shows them. ${notStarted(DENTAL_SEARCH)}`,
    });
  });

  it("hears of the searches that run first, and of the start only until it happened", async () => {
    const running =
      "Tell the founder that the searches on Reddit have not finished yet and that Huglead keeps trying, and call list_leads again in a few hours.";
    await start(first, "late payers");
    const second = await addSecond();

    await expect(ask("list_leads")).resolves.toMatchObject({
      next_step: `${running} ${notStarted(DENTAL_SEARCH)}`,
    });

    await start(second, "dental billing");
    await expect(ask("list_leads")).resolves.toMatchObject({ next_step: running });
  });

  it("isn't told of campaigns when there is only one", async () => {
    await expect(ask("get_started")).resolves.toMatchObject({ next_step: notStarted() });
  });
});

describe("an assistant and a paused campaign (integration)", () => {
  const ONE =
    "Tell the founder that no new leads arrive until the campaign is resumed with update_campaign.";
  const ALL =
    "Tell the founder that no new leads arrive until a campaign is resumed with update_campaign.";

  it("hears it from every tool when it is the only one, and may still change it", async () => {
    await start(first, "late payers");
    await setStatus(first, "paused");

    await expect(ask("get_started")).resolves.toMatchObject({
      products: [{ status: "ready" }],
      campaigns: [{ status: "paused" }],
      next_step: ONE,
    });
    await expect(ask("get_product")).resolves.toMatchObject({
      status: "paused",
      own_accounts: { confirmed: [] },
      next_step: ONE,
    });
    await expect(ask("list_leads")).resolves.toMatchObject({ status: "no_leads", next_step: ONE });
    await expect(ask("update_product", { ideal_customer: "Vets" })).resolves.toMatchObject({
      status: "paused",
      profile: { ideal_customer: "Vets" },
      next_step: `Show the founder the changed profile and confirm that it is right now. ${ONE}`,
    });
    await expect(ask("update_tracking", { add_phrases: ["vet billing"] })).resolves.toMatchObject({
      skipped: [],
      next_step: `Tell the founder that the change is saved. ${ONE}`,
    });
    await expect(phrasesOf(first)).resolves.toEqual(["late payers", "vet billing"]);
  });

  it("hears it only when every one is paused, or the one it named", async () => {
    const second = await addSecond();
    await setStatus(first, "paused");

    for (const [name, input] of [
      ["get_started", {}],
      ["get_product", {}],
      ["list_leads", {}],
      ["update_product", { offer: "Collects money" }],
    ] as const) {
      const { next_step: whileOneRuns } = await ask(name, input);
      expect([name, whileOneRuns]).toEqual([name, expect.not.stringContaining("resumed")]);
    }

    await expect(ask("list_leads", { campaign_id: first.id })).resolves.toMatchObject({
      next_step: ONE,
    });

    await setStatus(second, "paused");

    for (const [name, input] of [
      ["get_started", {}],
      ["get_product", {}],
      ["list_leads", {}],
      ["update_product", { offer: "Collects money" }],
      ["update_tracking", { remove_competitors: ["rival.example"] }],
    ] as const) {
      const { next_step: whilePaused } = await ask(name, input);
      expect([name, whilePaused]).toEqual([name, expect.stringContaining(ALL)]);
    }
  });

  it("is sent to the leads that are ready first", async () => {
    await seedLead(first, { lead: { status: "ready" } });
    await setStatus(first, "paused");

    await expect(ask("get_started")).resolves.toMatchObject({
      next_step: expect.stringMatching(/list_leads.*ready: 1/u),
    });
    await expect(ask("list_leads")).resolves.toMatchObject({
      status: "found",
      next_step: expect.stringMatching(new RegExp(`^Show the founder each lead.*${ONE}$`, "u")),
    });
  });
});

describe("an assistant that creates a campaign (integration)", () => {
  it("gets whom Huglead will look for, to show it to the founder", async () => {
    const model = answerModel({});

    const answer = await ask("create_campaign", CREATE);

    expect(model).toHaveLength(2);
    expect(answer).toEqual({
      status: "active",
      campaign_id: expect.any(String),
      name: "Dental clinics",
      version: expect.any(String),
      company: {
        name: "Acme",
        industry: null,
        description: "Reminds late payers",
        key_features: [],
        social_proof: [],
        offer: "Chases late invoices",
        competitors: [expect.objectContaining({ name: "Rival" })],
      },
      looks_for: {
        ideal_customer: DENTISTS,
        target_titles: acmeTargets.titles,
        target_industries: ["Design"],
        target_locations: ["Europe", "Germany"],
        target_company_types: ["Private company"],
        target_company_sizes: ["1-10", "11-50"],
        exclusions: acmeWords.exclusions,
        keywords: acmeWords.keywords,
        tracked_events: expect.any(Array),
        campaign_goal: "meetings",
        pain_points: ["clients pay late"],
        tone: null,
        voice: "Friendly",
      },
      suggested: true,
      next_step: expect.stringMatching(
        /Show the founder whom.*update_product and this campaign_id\. The search starts about two minutes after/u,
      ),
    });
    expect(sentJobs).toEqual([
      expect.objectContaining({ type: "campaign.start", campaignId: answer.campaign_id }),
    ]);
    expect(sentJobs.map((job) => jobDelays.get(job))).toEqual([
      engineConstants.targetingChanges.quietMs / time.ONE_SECOND,
    ]);
    await expect(
      ask("update_product", { campaign_id: answer.campaign_id, target_titles: ["Dentist"] }),
    ).resolves.toMatchObject({
      campaign: { name: "Dental clinics" },
      profile: { ideal_customer: DENTISTS, target_titles: ["Dentist"] },
    });
  });

  it("asks the founder for the targets when nothing could be suggested", async () => {
    answerModel({}, undefined, {
      targets: vendorFailure(500, "BROKEN"),
      words: vendorFailure(500, "BROKEN"),
    });

    await expect(ask("create_campaign", CREATE)).resolves.toMatchObject({
      status: "active",
      looks_for: { ideal_customer: DENTISTS, target_titles: [], keywords: [] },
      suggested: false,
      next_step: expect.stringMatching(/could not suggest.*Ask the founder for.*update_product/u),
    });
  });

  it.each(WITHOUT_LICENSE)(
    "learns with the license %j that it is paused, and which ones are active",
    async (state) => {
      license.read.mockResolvedValue(state);
      answerModel({});
      const second = await addSecond({ name: "Vets" });
      await addSecond({ name: "Farms", status: "paused" });

      await expect(ask("create_campaign", CREATE)).resolves.toMatchObject({
        status: "paused",
        suggested: true,
        active_campaigns: [
          { campaign_id: first.id, name: "Main campaign" },
          { campaign_id: second.campaignId, name: "Vets" },
        ],
        next_step: expect.stringMatching(
          /paused\. Only 2 campaigns can be active at a time\. Active now: "Main campaign" and "Vets"\. Ask the founder which one to pause/u,
        ),
      });
      expect(sentJobs).toEqual([]);
    },
  );

  it("creates as many active ones as wanted with a valid license", async () => {
    license.read.mockResolvedValue({ status: "valid" });
    answerModel({});
    await addSecond({ name: "Vets" });

    await expect(ask("create_campaign", CREATE)).resolves.toMatchObject({ status: "active" });
  });

  it("names no limit when a license key arrived in the meantime", async () => {
    answerModel({});
    await addSecond({ name: "Vets" });
    const list = campaignService.listOfOrganization.bind(campaignService);
    vi.spyOn(campaignService, "listOfOrganization").mockImplementationOnce(async (id) => {
      license.read.mockResolvedValue({ status: "valid" });
      return list(id);
    });

    await expect(ask("create_campaign", CREATE)).resolves.toMatchObject({
      status: "paused",
      next_step: expect.stringMatching(/The new campaign is paused\. Active now: "Main campaign"/u),
    });
  });

  it("is told that a name is taken, whatever its case, and creates nothing", async () => {
    const model = answerModel({});
    await addSecond();

    await expect(
      expectNothingChanged(async () =>
        ask("create_campaign", { ...CREATE, name: "DENTAL clinics" }),
      ),
    ).resolves.toMatchObject({
      status: "name_taken",
      next_step: expect.stringMatching(/already has this name.*Ask the founder/u),
    });
    expect(model).toEqual([]);
  });

  it("is told that there can't be more campaigns, and creates nothing", async () => {
    const model = answerModel({});

    for (let count = 1; count < limits.MAX_CAMPAIGNS; count += 1) {
      await addSecond({ name: `Campaign ${String(count)}`, status: "paused" });
    }

    await expect(
      expectNothingChanged(async () => ask("create_campaign", CREATE)),
    ).resolves.toMatchObject({
      status: "campaign_limit_reached",
      next_step: expect.stringMatching(/has 20 campaigns and can't have more\. Do not try again/u),
    });
    expect(model).toEqual([]);

    license.read.mockResolvedValue({ status: "valid" });
    await expect(ask("create_campaign", CREATE)).resolves.toMatchObject({ status: "active" });
  });

  it("creates one of two with the same name at the same moment", async () => {
    answerModel({});

    const answers = await Promise.all([
      ask("create_campaign", CREATE),
      ask("create_campaign", CREATE),
    ]);

    expect(answers.map(({ status }) => status).toSorted()).toEqual(["active", "name_taken"]);
    await expect(prisma.campaign.count({ where: { productId: first.id } })).resolves.toBe(2);
  });

  it("is sent back to the start when the profile is written again in the meantime", async () => {
    answerModel({});
    const create = campaignService.create.bind(campaignService);
    vi.spyOn(campaignService, "create").mockImplementationOnce(async (...input) => {
      await changeProduct(first.id, { status: "building" });
      return create(...input);
    });

    await expect(reply("create_campaign", CREATE)).resolves.toEqual(CHANGED_MEANWHILE);
    await expect(prisma.campaign.count({ where: { productId: first.id } })).resolves.toBe(1);
  });
});

describe("an assistant that renames, pauses and resumes a campaign (integration)", () => {
  let second: CampaignProduct;

  async function stored() {
    const { name, status } = await prisma.campaign.findUniqueOrThrow({
      where: { id: second.campaignId },
    });

    return { name, status };
  }

  beforeEach(async () => {
    second = await addSecond();
  });

  it("does each alone, and a rename with a new status in one call", async () => {
    const campaign_id = second.campaignId;

    await expect(ask("update_campaign", { campaign_id, name: " Dentists " })).resolves.toEqual({
      status: "active",
      campaign_id,
      name: "Dentists",
      next_step: expect.stringContaining("new name"),
    });
    await expect(ask("update_campaign", { campaign_id, status: "paused" })).resolves.toEqual({
      status: "paused",
      campaign_id,
      name: "Dentists",
      next_step: expect.stringMatching(/leads can still be used\. No new ones arrive until/u),
    });
    await expect(
      ask("update_campaign", { campaign_id, name: "Clinics", status: "active" }),
    ).resolves.toEqual({
      status: "active",
      campaign_id,
      name: "Clinics",
      next_step: expect.stringMatching(/is active\. New leads from it arrive/u),
    });
    await expect(stored()).resolves.toEqual({ name: "Clinics", status: "active" });
    expect(sentJobs).toContainEqual(
      expect.objectContaining({ type: "campaign.start", campaignId: campaign_id }),
    );
  });

  it.each(WITHOUT_LICENSE)(
    "changes nothing with the license %j when a resume is refused, not even the name",
    async (state) => {
      license.read.mockResolvedValue(state);
      await setStatus(second, "paused");
      const third = await addSecond({ name: "Vets" });

      const answer = await expectNothingChanged(async () =>
        ask("update_campaign", {
          campaign_id: second.campaignId,
          name: "Clinics",
          status: "active",
        }),
      );

      expect(answer).toEqual({
        status: "active_limit_reached",
        active_campaigns: [
          { campaign_id: first.id, name: "Main campaign" },
          { campaign_id: third.campaignId, name: "Vets" },
        ],
        next_step: expect.stringMatching(
          /Nothing was changed\. Only 2 campaigns can be active at a time\. Active now: "Main campaign" and "Vets"\./u,
        ),
      });
    },
  );

  it("resumes a third one with a valid license", async () => {
    await setStatus(second, "paused");
    await addSecond({ name: "Vets" });
    license.read.mockResolvedValue({ status: "valid" });

    await expect(
      ask("update_campaign", { campaign_id: second.campaignId, status: "active" }),
    ).resolves.toMatchObject({ status: "active" });
  });

  it("changes nothing when another campaign has the name, not even the status", async () => {
    await expect(
      expectNothingChanged(async () =>
        ask("update_campaign", {
          campaign_id: second.campaignId,
          name: "MAIN campaign",
          status: "paused",
        }),
      ),
    ).resolves.toMatchObject({
      status: "name_taken",
      next_step: expect.stringContaining("keeps its own"),
    });
  });

  it("needs a name or a status, and one that exists", async () => {
    for (const input of [{}, { status: "starting" }, { name: "\u200B" }]) {
      const { isError } = await expectNothingChanged(async () =>
        reply("update_campaign", { campaign_id: second.campaignId, ...input }),
      );

      expect(isError).toBe(true);
    }
  });

  it("is sent back to the start when the profile is written again in the meantime", async () => {
    const change = campaignService.renameAndSetStatus.bind(campaignService);
    vi.spyOn(campaignService, "renameAndSetStatus").mockImplementationOnce(async (...input) => {
      await changeProduct(first.id, { status: "building" });
      return change(...input);
    });

    await expect(
      reply("update_campaign", { campaign_id: second.campaignId, status: "paused" }),
    ).resolves.toEqual(CHANGED_MEANWHILE);
    await expect(stored()).resolves.toEqual({ name: "Dental clinics", status: "active" });
  });
});

describe("an assistant whose profile isn't ready (integration)", () => {
  it.each([
    ["building", "working"],
    ["needs_description", "needs_description"],
  ] as const)("hears while it is %s how the product stands, and changes nothing", async (...of) => {
    const [status, shown] = of;
    const second = await addSecond();
    await changeProduct(first.id, { status });
    const product = await ask("get_product");
    expect(product).toMatchObject({ status: shown });

    for (const [name, input] of [
      ["create_campaign", { ...CREATE, name: "Vets" }],
      ["update_campaign", { campaign_id: second.campaignId, status: "paused" }],
      ["update_product", { campaign_id: second.campaignId, ideal_customer: "Vets" }],
      ["update_product", { ideal_customer: "Vets" }],
      ["update_tracking", { add_phrases: ["late payers"] }],
      ["get_product", { campaign_id: second.campaignId }],
    ] as const) {
      const answer = await expectNothingChanged(async () => ask(name, input));
      expect([name, answer]).toEqual([name, product]);
    }
  });
});

describe("who may create and change campaigns through an assistant (integration)", () => {
  it.each([
    ["create_campaign", CREATE],
    ["update_campaign", { status: "paused" }],
  ] as const)("refuses %s to a member, and lets an admin", async (name, input) => {
    answerModel({});
    const { campaignId } = await addSecond({ name: "Vets" });
    const call = name === "update_campaign" ? { ...input, campaign_id: campaignId } : input;

    await expect(
      expectNothingChanged(async () => reply(name, call, organization.member)),
    ).resolves.toEqual({
      isError: true,
      text: expect.stringMatching(/needs an owner or admin/u),
    });
    await expect(reply(name, call, organization.admin)).resolves.toMatchObject({
      isError: undefined,
    });
  });
});
