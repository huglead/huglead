import { type CampaignProduct, prisma, repositories } from "@huglead/db";
import { limits, routes, time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { loadTools } from "../../src/engine/tools/registry.js";
import { env } from "../../src/env.js";
import { callTool } from "../../src/mcp/call-tool.js";
import type { McpCaller } from "../../src/mcp/setup/setup-call.js";
import { setupTools } from "../../src/mcp/setup/setup-tools.js";
import { addCampaign, type ProductData, storedProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { seedLead, seedLeads } from "../helpers/engine-leads.js";
import { resetEngine } from "../helpers/engine-source.js";
import {
  deleteStarters,
  seedOwned,
  seedStarter,
  seedUnpaid,
  setCreator,
} from "../helpers/preview.js";
import { toolInputs } from "../helpers/tool-workspace.js";

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("node:dns/promises", () => ({
  lookup: async (): Promise<LookupAddress[]> => [{ address: "203.0.113.10", family: 4 }],
}));

type Answer = Record<string, unknown>;

const LIMIT = limits.MAX_BETA_LEADS_PER_ACCOUNT;
const USED_UP =
  "This account has reached its limit of 500 people checked, so Huglead has stopped looking for new people. Only the ones who fit become leads. Tell the founder that all their leads stay and that they can go on working with them. The public launch is coming soon. Until then they can host Huglead themselves: the code is at https://github.com/huglead/huglead. It stops at 500 people checked for each account there too, until they add a license key. There is nothing to buy yet, so don't offer to pay.";
const PROMISE =
  /arrive|first leads come|keeps searching|look(?:s|ing) for (?:their |the )?(?:first )?leads|more searches|searches are running|start within/iu;
const ContentSchema = z.tuple([z.object({ text: z.string() })]);
const AnswerSchema = z.looseObject({ next_step: z.string().min(1) });
const REVIEWED = {
  campaignGoal: "meetings",
  description: "Reminds late payers",
  industry: "Software",
  keyFeatures: ["Automatic reminders"],
  keywords: ["late invoices"],
  onboardingStep: "review",
  targetTitles: ["Studio owner"],
  tone: "direct",
} satisfies Partial<ProductData>;

const tools = new Map((await loadTools()).map((tool) => [tool.name, tool]));

let founder: McpCaller["user"];

async function ask(name: string, input: Answer = {}): Promise<Answer> {
  const tool = tools.get(name);

  if (tool === undefined) {
    throw new Error(`There is no tool named ${name}`);
  }

  const { content } = await callTool(tool, { ipAddress: "198.51.100.20", user: founder }, input);
  return AnswerSchema.parse(JSON.parse(ContentSchema.parse(content)[0].text));
}

async function seedOfAccount(data: Partial<ProductData> = {}): Promise<CampaignProduct> {
  const product = await seedOwned(founder, data);
  await setCreator(product.organizationId, founder.id);

  return product;
}

async function seedStarted(data: Partial<ProductData> = {}): Promise<CampaignProduct> {
  const product = await seedOfAccount(data);
  await repositories.organization.startBeta(product.organizationId, new Date());

  return product;
}

async function useUpLeads(): Promise<void> {
  const elsewhere = await seedUnpaid();
  await setCreator(elsewhere.organizationId, founder.id);
  await seedLeads(elsewhere, LIMIT, "won");
}

function inputsFor(product: CampaignProduct, leadId: string = randomUUID()): [string, Answer][] {
  const workspace = { leadId, phrase: "late payers", product, spellings: [product.url ?? ""] };
  return Object.entries<Answer>(toolInputs(workspace)).filter(([name]) => tools.has(name));
}

function setupPage({ organizationId }: CampaignProduct): string {
  return `${env.APP_URL}${routes.onboardingOrganization(organizationId)}`;
}

beforeEach(async () => {
  await resetEngine();
  await deleteStarters();
  founder = { ...(await seedStarter(`${randomUUID()}@studio.example`)), name: "Robin Invented" };
});

afterAll(async () => {
  await resetEngine();
  await deleteStarters();
  await prisma.$disconnect();
});

describe("an assistant whose founder reached the beta's limit (integration)", () => {
  it.each([
    ["ready", "Call list_leads and show the founder the leads that are ready: 2. "],
    [
      "new",
      "Tell the founder that people were found and are being looked up, and call list_leads in a minute. ",
    ],
    ["won", ""],
  ] as const)(
    "hears from get_started what to do with %s leads first, and then how it goes on",
    async (status, step) => {
      await seedLeads(await seedStarted(), 2, status);

      await expect(ask("get_started")).resolves.toMatchObject({
        people_checked: 2,
        people_checked_limit: LIMIT,
        next_step: expect.not.stringContaining("people checked"),
      });

      await useUpLeads();
      await expect(ask("get_started")).resolves.toMatchObject({
        people_checked: LIMIT + 2,
        people_checked_limit: LIMIT,
        next_step: `${step}${USED_UP}`,
      });
    },
  );

  it("lists what is there, and expects nothing more", async () => {
    const product = await seedStarted();
    await useUpLeads();

    await expect(ask("list_leads")).resolves.toMatchObject({
      status: "no_leads",
      next_step: USED_UP,
    });

    await seedLeads(product, 1, "new");
    await expect(ask("list_leads")).resolves.toMatchObject({
      next_step: `Tell the founder that leads are being prepared, and call list_leads again in a minute. ${USED_UP}`,
    });

    await seedLead(product, {
      lead: { status: "ready", statusChangedAt: new Date(Date.now() - 2 * time.ONE_DAY) },
    });
    await expect(ask("list_leads", { days: 1 })).resolves.toMatchObject({
      status: "no_leads",
      next_step: `Tell the founder that nothing is new; earlier leads exist, and list_leads without days and skip shows them. ${USED_UP}`,
    });
    await expect(ask("list_leads")).resolves.toMatchObject({
      status: "found",
      next_step: expect.stringMatching(/^Show the founder each lead.*There is nothing to buy yet/u),
    });

    await seedLeads(product, 1, "contacted");
    await expect(ask("list_leads", { status: "contacted" })).resolves.toMatchObject({
      status: "found",
      next_step:
        "Ask the founder what has happened with these leads since, and record it with record_outcomes.",
    });
  });

  it("saves every change, and announces no search for it", async () => {
    const product = await seedStarted();
    await useUpLeads();

    await expect(ask("update_product", { voice: "Calm" })).resolves.toMatchObject({
      profile: { voice: "Calm" },
      next_step: `Show the founder the changed profile and confirm that it is right now. ${USED_UP}`,
    });
    await expect(ask("update_tracking", { add_phrases: ["late payers"] })).resolves.toMatchObject({
      skipped: [],
      next_step: `Tell the founder that the change is saved. ${USED_UP}`,
    });
    await expect(
      ask("update_tracking", { remove_phrases: ["never watched"] }),
    ).resolves.toMatchObject({
      next_step: expect.stringMatching(
        /could not be done.*Everything else in this call was done\. This account has reached its limit of 500 people checked/u,
      ),
    });
    await expect(storedProduct(product.id)).resolves.toMatchObject({ voice: "Calm" });
  });

  it.each(["building", "needs_description"] as const)(
    "doesn't wait for a product that is %s",
    async (status) => {
      await seedStarted({ status });
      await useUpLeads();

      for (const [name, input] of [
        ["get_started", {}],
        ["get_product", {}],
        ["list_leads", {}],
        ["update_product", { voice: "Calm" }],
      ] as const) {
        expect([name, await ask(name, input)]).toEqual([
          name,
          expect.objectContaining({ next_step: USED_UP }),
        ]);
      }
    },
  );

  it("hears from no tool that Huglead still searches", async () => {
    const product = await seedStarted();
    const { id: leadId } = await seedLead(product);
    await useUpLeads();

    for (const [name, input] of [
      ...inputsFor(product, leadId),
      ["get_playbook", { topic: "daily_run" }] as const,
    ]) {
      const { next_step: nextStep } = await ask(name, input);
      expect([name, nextStep]).toEqual([name, expect.not.stringMatching(PROMISE)]);
    }
  });

  it.each(["active", "paused"] as const)(
    "hears the same about several campaigns while they are %s, and may still change them",
    async (status) => {
      const product = await seedStarted();
      const { campaignId: campaign_id } = await addCampaign(product, { name: "Vets", status });
      await prisma.campaign.update({ where: { id: product.id }, data: { status } });
      await useUpLeads();

      for (const [name, input] of [
        ["get_started", {}],
        ["get_product", {}],
        ["get_product", { campaign_id }],
        ["list_leads", {}],
        ["list_leads", { campaign_id }],
        ["update_product", { offer: "Collects money" }],
        ["update_product", { campaign_id, ideal_customer: "Vets" }],
        ["update_tracking", { campaign_id, add_phrases: ["vet billing"] }],
        ["create_campaign", { name: "Farms", ideal_customer: "Farmers" }],
        ["update_campaign", { campaign_id, status: "paused" }],
        ["update_campaign", { campaign_id, status: "active" }],
      ] as const) {
        const { next_step: nextStep } = await ask(name, input);
        expect([name, nextStep]).toEqual([name, expect.stringContaining(USED_UP)]);
        expect([name, nextStep]).toEqual([
          name,
          expect.not.stringMatching(/search starts|starts within|resumed|every active/u),
        ]);
        expect([name, nextStep]).toEqual([name, expect.not.stringMatching(PROMISE)]);
      }

      const { next_step: compared } = await ask("get_report");
      expect(compared).toEqual(expect.not.stringMatching(PROMISE));
    },
  );
});

describe("the setup of another organization of that account (integration)", () => {
  it("shows what is stored, saves corrections and starts nothing with an earlier confirmation", async () => {
    const product = await seedOfAccount(REVIEWED);
    const { confirmation } = await ask("get_product");
    await useUpLeads();

    const started = await ask("get_started");
    expect(started).toMatchObject({
      people_checked: LIMIT,
      people_checked_limit: LIMIT,
      next_step: USED_UP,
      status: "targeting_to_confirm",
    });

    const confirmed = await ask("confirm_setup", { confirmation });
    expect(confirmed).toMatchObject({
      next_step: USED_UP,
      status: "targeting_to_confirm",
      targeting: { target_titles: ["Studio owner"] },
    });
    expect(confirmed).not.toHaveProperty("confirmation");

    await expect(ask("update_product", { industry: "Finance" })).resolves.toMatchObject({
      company: { industry: "Finance" },
      next_step: USED_UP,
    });
    await expect(
      prisma.organization.findUniqueOrThrow({ where: { id: product.organizationId } }),
    ).resolves.toMatchObject({ betaStartedAt: null });
    expect(sentJobs).toEqual([]);
  });

  it("shows an outdated correction the profile and its version, also when the website said nothing", async () => {
    const product = await seedOfAccount({
      ...REVIEWED,
      description: null,
      onboardingStep: "profile",
    });
    await useUpLeads();
    const industry = "Finance";

    const refused = await ask("update_product", { industry, version: "of-something-else" });
    expect(refused).toMatchObject({
      status: "changed_meanwhile",
      company: { description: null, industry: "Software" },
      targeting: { target_titles: ["Studio owner"] },
      version: expect.any(String),
      next_step: expect.stringMatching(
        /^Nothing was changed.*This answer shows the profile.*limit of 500 people checked/u,
      ),
    });
    await expect(storedProduct(product.id)).resolves.toMatchObject({ industry: "Software" });

    await expect(
      ask("update_product", { industry, version: refused.version }),
    ).resolves.toMatchObject({ company: { industry }, next_step: USED_UP });
  });

  it("works out no ideal customer, and reads no website", async () => {
    await seedOfAccount({ ...REVIEWED, icp: "", offer: "", onboardingStep: "profile" });
    const profile = await ask("get_product");
    const website = "other.example";
    const reading = await ask("set_product", { website });
    expect(profile).toMatchObject({ status: "profile_to_confirm" });
    expect(reading).toMatchObject({ status: "website_to_confirm" });
    await useUpLeads();

    for (const [name, input] of [
      ["confirm_setup", { confirmation: profile.confirmation }],
      ["set_product", { confirmation: reading.confirmation, website }],
    ] as const) {
      await expect(ask(name, input), name).resolves.toMatchObject({
        next_step: expect.stringContaining(USED_UP),
      });
    }

    expect(sentJobs).toEqual([]);
  });

  it("asks for no website when there is none yet", async () => {
    const { id } = await seedOfAccount({ onboardingStep: "website" });
    await prisma.product.delete({ where: { id } });
    await useUpLeads();

    for (const name of ["get_started", "get_product"]) {
      const answer = await ask(name);
      expect(answer, name).toMatchObject({ next_step: USED_UP, status: "no_product" });
      expect(answer, name).not.toHaveProperty("company");
    }
  });

  it("hears the same from every other tool", async () => {
    const product = await seedOfAccount(REVIEWED);
    await useUpLeads();

    for (const [name, input] of inputsFor(product).filter(([tool]) => !setupTools.has(tool))) {
      expect([name, await ask(name, input)]).toEqual([
        name,
        { plan: "setup", setup_page: setupPage(product), next_step: USED_UP },
      ]);
    }
  });
});
