import {
  type OrganizationRole,
  prisma,
  type Prisma,
  type Product,
  repositories,
} from "@huglead/db";
import { limits, routes } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { app } from "../../src/app.js";
import { previewConstants } from "../../src/engine/preview/constants.js";
import { loadTools } from "../../src/engine/tools/registry.js";
import { env } from "../../src/env.js";
import { callTool } from "../../src/mcp/call-tool.js";
import type { McpCaller } from "../../src/mcp/setup/setup-call.js";
import { setupTools } from "../../src/mcp/setup/setup-tools.js";
import { organizationService, previewService, productService } from "../../src/services/index.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import {
  acmePage,
  acmeProfile,
  answerBrands,
  answerModel,
  answerScrape,
  deliverBuildJobs,
  deliverJobs,
  takeJobs,
} from "../helpers/engine-profile.js";
import { resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import { mcpTestClient } from "../helpers/mcp-client.js";
import { oauthTestClient } from "../helpers/oauth-client.js";
import {
  deleteStarters,
  previewTimes,
  seedOwned,
  seedStarter,
  subscribePaying,
} from "../helpers/preview.js";
import { toolInputs } from "../helpers/tool-workspace.js";

vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("node:dns/promises", () => ({
  lookup: async (): Promise<LookupAddress[]> => [{ address: "203.0.113.10", family: 4 }],
}));

type Answer = Record<string, unknown>;

const TEST_EMAIL_DOMAIN = "@mcp-beta.test";
const IP_ADDRESS = "198.51.100.20";
const ABOUT_PAYING =
  /\b(?:billing|checkout|paid|pay|paying|payment|pays|price|pricing|subscribe|subscription)\b/iu;
const ContentSchema = z.tuple([z.object({ text: z.string() })]);
const AnswerSchema = z.looseObject({ next_step: z.string().min(1) });
const REVIEWED = {
  campaignGoal: "meetings",
  description: "Reminds late payers",
  industry: "Software",
  keyFeatures: ["Automatic reminders"],
  keywords: ["late invoices"],
  keywordSuggestions: ["unpaid invoices"],
  onboardingStep: "review",
  targetTitles: ["Studio owner"],
  tone: "direct",
} satisfies Partial<Prisma.ProductUncheckedCreateInput>;
const FINISH_SETUP =
  "The setup is not finished. Call get_started to go on with it. After that Huglead starts looking for leads.";

const tools = new Map((await loadTools()).map((tool) => [tool.name, tool]));

let founder: McpCaller["user"];

function withoutPaying(answer: Answer): Answer {
  expect(answer).not.toHaveProperty("checkout_url");
  expect(answer.next_step).toEqual(expect.not.stringMatching(ABOUT_PAYING));

  return answer;
}

async function ask(name: string, input: Answer = {}): Promise<Answer> {
  const tool = tools.get(name);

  if (tool === undefined) {
    throw new Error(`There is no tool named ${name}`);
  }

  const caller = { ipAddress: IP_ADDRESS, user: founder };
  const { content } = await callTool(tool, caller, input);

  return withoutPaying(AnswerSchema.parse(JSON.parse(ContentSchema.parse(content)[0].text)));
}

async function newFounder(): Promise<McpCaller["user"]> {
  return { ...(await seedStarter(`${randomUUID()}@studio.example`)), name: "Robin Invented" };
}

async function seedReviewed(
  data: Partial<Prisma.ProductUncheckedCreateInput> = {},
): Promise<Product> {
  return seedOwned(founder, { ...REVIEWED, ...data });
}

async function organizationOf({ organizationId }: Pick<Product, "organizationId">) {
  return prisma.organization.findUniqueOrThrow({ where: { id: organizationId } });
}

async function startedAt(product: Product): Promise<Date | null> {
  return (await organizationOf(product)).betaStartedAt;
}

function setupPage({ organizationId }: Pick<Product, "organizationId">): string {
  return `${env.APP_URL}${routes.onboardingOrganization(organizationId)}`;
}

async function headOf(product: Product, status: string): Promise<Answer> {
  return {
    organization: (await organizationOf(product)).slug,
    plan: "setup",
    status,
    setup_page: setupPage(product),
    product_id: product.id,
    website: product.url,
  };
}

function inputsFor(product: Product): Map<string, Answer> {
  const workspace = { leadId: randomUUID(), phrase: "late payers", product, spellings: [] };
  return new Map<string, Answer>(Object.entries(toolInputs(workspace)));
}

beforeEach(async () => {
  await resetEngine();
  await deleteStarters();
  founder = await newFounder();
  sentJobs.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await deleteStarters();
  await prisma.organization.deleteMany({
    where: { members: { some: { user: { email: { endsWith: TEST_EMAIL_DOMAIN } } } } },
  });
  await prisma.user.deleteMany({ where: { email: { endsWith: TEST_EMAIL_DOMAIN } } });
  await prisma.$disconnect();
});

describe("an assistant during the beta (integration)", () => {
  it("takes a new account from get_started to the full search, and never talks about paying", async () => {
    installFetchRoutes();
    answerScrape(acmePage);
    answerBrands({ "acme.example": {}, "rival.example": {} });
    answerModel(acmeProfile);
    const [webOrigin = env.APP_URL] = env.CORS_ORIGIN;
    const assistant = oauthTestClient({ app, apiOrigin: env.BASE_URL, webOrigin });
    const person = await assistant.signUp(TEST_EMAIL_DOMAIN);
    const { access_token: token } = await assistant.tokensFor(person);
    const { answer, client } = await mcpTestClient({
      app,
      address: `${env.BASE_URL}/mcp`,
    }).connect(token);
    const say = async (tool: string, input?: Answer) => withoutPaying(await answer(tool, input));

    await expect(say("get_started")).resolves.toEqual({
      plan: "setup",
      status: "no_product",
      setup_page: `${env.APP_URL}/onboarding`,
      next_step: expect.stringMatching(/website.*set_product/u),
    });

    const website = "acme.example";
    const { confirmation } = await say("set_product", { website });
    await expect(say("set_product", { website, confirmation })).resolves.toMatchObject({
      plan: "setup",
      status: "working",
    });
    await deliverBuildJobs();
    const profile = await say("update_product", { campaign_goal: "meetings", tone: "direct" });
    expect(profile).toMatchObject({ plan: "setup", status: "profile_to_confirm" });
    await expect(
      say("confirm_setup", { confirmation: profile.confirmation }),
    ).resolves.toMatchObject({ plan: "setup", status: "working" });
    await deliverJobs(takeJobs("customer.write"));

    const targeting = await say("get_product");
    expect(targeting).toMatchObject({
      plan: "setup",
      status: "targeting_to_confirm",
      targeting: { offer: acmeProfile.offer },
      next_step: expect.stringMatching(/confirm_setup.*and Huglead starts looking for leads\.$/u),
    });

    const started = await say("confirm_setup", { confirmation: targeting.confirmation });
    const organization = await prisma.organization.findFirstOrThrow({
      where: { members: { some: { userId: person.id } } },
      include: { product: true },
    });
    expect(started).toEqual({
      organization: organization.slug,
      plan: "beta",
      status: "started",
      setup_page: setupPage({ organizationId: organization.id }),
      product_id: organization.product?.id,
      website: "https://acme.example",
      next_step:
        "Huglead is looking for leads now. Tell the founder that the first ones usually show up within a few minutes, then call list_leads.",
    });
    expect(organization).toMatchObject({
      betaStartedAt: expect.any(Date),
      product: { previewEndsAt: null, status: "building" },
    });
    expect(takeJobs("profile.build")).toEqual([
      { type: "profile.build", productId: organization.product?.id, startedAt: expect.any(String) },
    ]);

    await expect(say("get_started")).resolves.toMatchObject({
      plan: "beta",
      products: [{ product_id: organization.product?.id }],
    });
    await expect(say("list_leads")).resolves.toMatchObject({ leads: [] });
    await expect(
      say("confirm_setup", { confirmation: targeting.confirmation }),
    ).resolves.toMatchObject({ status: "finished" });

    const { tools: listed } = await client.listTools();
    expect(listed.map(({ name }) => name)).toEqual([...tools.keys()]);
    expect(JSON.stringify(listed)).not.toMatch(ABOUT_PAYING);
    expect(client.getInstructions()).toContain(
      "Huglead is in beta and free, so never talk about paying. Until the setup is finished, these tools set Huglead up: pass a confirmation on only after the founder said yes to exactly what its answer shows.",
    );
  });

  it("has every tool but manage_billing", async () => {
    const withoutBilling = [...inputsFor(await seedReviewed()).keys()].filter(
      (name) => name !== "manage_billing",
    );

    expect([...tools.keys()].toSorted()).toEqual(withoutBilling.toSorted());
  });
});

describe("a product past its profile during the beta (integration)", () => {
  it.each<[string, Partial<Prisma.ProductUncheckedCreateInput>, "canceled" | null]>([
    ["is at the review", {}, null],
    ["stands at the leads step", { onboardingStep: "leads" }, null],
    ["stands at the address step", { onboardingStep: "address" }, null],
    ["stands at the payment step", { onboardingStep: "payment" }, null],
    ["has an open preview", { previewEndsAt: previewTimes.searched() }, null],
    ["had a preview", { onboardingStep: "leads", previewEndsAt: previewTimes.ended() }, null],
    ["finished with a plan that ended", { onboardingStep: null }, "canceled"],
  ])(
    "that %s waits for a yes to its targeting, which starts the search",
    async (_case, data, status) => {
      const product = await seedReviewed(data);

      if (status !== null) {
        await subscribePaying(product.organizationId, status);
      }

      const head = await headOf(product, "targeting_to_confirm");
      const summary = { ...head, next_step: expect.stringContaining("get_product") };

      await expect(ask("get_started")).resolves.toEqual({
        ...summary,
        leads_found: 0,
        lead_limit: limits.MAX_BETA_LEADS_PER_ACCOUNT,
      });
      await expect(ask("list_leads")).resolves.toEqual(summary);

      const targeting = await ask("get_product");
      expect(targeting).toMatchObject({ ...head, targeting: { target_titles: ["Studio owner"] } });
      const { confirmation } = targeting;

      await expect(ask("confirm_setup", { confirmation: "of-nothing" })).resolves.toMatchObject({
        ...head,
        next_step: expect.stringContaining("Nothing was started"),
      });
      await expect(startedAt(product)).resolves.toBeNull();
      await expect(ask("confirm_setup", { confirmation })).resolves.toMatchObject({
        ...head,
        plan: "beta",
        status: "started",
      });
      await expect(startedAt(product)).resolves.toEqual(expect.any(Date));
    },
  );

  it.each([
    ["is being worked on", { onboardingStep: null, status: "building" }, "working"],
    ["was never described", { offer: "", onboardingStep: null }, "no_product"],
  ] as const)("that %s has nothing to confirm", async (_case, data, status) => {
    const product = await seedReviewed(data);

    await expect(ask("confirm_setup", { confirmation: "yes" })).resolves.toMatchObject({
      status,
      next_step: expect.stringContaining("there is nothing to confirm right now"),
    });
    await expect(startedAt(product)).resolves.toBeNull();
    expect(sentJobs).toEqual([]);
  });

  it("starts nothing when the founder saves an edit on the page just before the search", async () => {
    const product = await seedReviewed();
    const { confirmation } = await ask("get_product");
    const { findMembershipAccess } = repositories.organization;
    vi.spyOn(repositories.organization, "findMembershipAccess").mockImplementationOnce(
      async (...input) => {
        await productService.updateOfOrganization(product.organizationId, { industry: "Finance" });
        return findMembershipAccess.apply(repositories.organization, input);
      },
    );

    await expect(ask("confirm_setup", { confirmation })).resolves.toMatchObject({
      plan: "setup",
      status: "targeting_to_confirm",
      company: { industry: "Finance" },
      confirmation: expect.not.stringMatching(new RegExp(`^${String(confirmation)}$`, "u")),
      next_step: expect.stringContaining("Nothing was started, because the setup changed"),
    });
    await expect(startedAt(product)).resolves.toBeNull();
    expect(sentJobs).toEqual([]);
  });

  it("sends the founder to the page when no more searches can start from here", async () => {
    for (let count = 0; count < previewConstants.places.betaStartsPerPerson.count; count += 1) {
      const { organizationId } = await seedReviewed();
      await previewService.startBeta({ ipAddress: IP_ADDRESS, organizationId, user: founder });
    }

    const product = await seedReviewed();
    const { slug: organization } = await organizationOf(product);
    const { confirmation } = await ask("get_product", { organization });
    sentJobs.length = 0;

    await expect(ask("confirm_setup", { confirmation, organization })).resolves.toEqual({
      ...(await headOf(product, "targeting_to_confirm")),
      next_step:
        "Huglead can't start another search from here right now. Give the founder the link in setup_page: they can start the search there themselves. If that doesn't work either, they can write to support@huglead.com.",
    });
    await expect(startedAt(product)).resolves.toBeNull();
    expect(sentJobs).toEqual([]);
  });

  it.each([
    ["after a preview", { previewEndsAt: previewTimes.ended() }],
    ["of a finished product", { onboardingStep: null }],
  ])("keeps the website %s", async (_case, data) => {
    const { id, organizationId, url } = await seedReviewed(data);

    await expect(ask("set_product", { website: "other.example" })).resolves.toMatchObject({
      status: "targeting_to_confirm",
      next_step: expect.stringContaining("the website stays as it is"),
    });
    await expect(repositories.product.findByOrganizationId(organizationId)).resolves.toMatchObject({
      id,
      url,
    });
    expect(sentJobs).toEqual([]);
  });
});

describe("an organization that isn't set up during the beta (integration)", () => {
  it("sends its owner back to the setup from every other tool", async () => {
    const product = await seedReviewed({ onboardingStep: null });
    const others = [...inputsFor(product)].filter(
      ([name]) => tools.has(name) && !setupTools.has(name),
    );

    for (const [name, input] of others) {
      expect([name, await ask(name, input)]).toEqual([
        name,
        { plan: "setup", setup_page: setupPage(product), next_step: FINISH_SETUP },
      ]);
    }

    expect(others).toHaveLength(tools.size - setupTools.size);
  });

  it("sends somebody without an organization to the setup", async () => {
    await expect(ask("get_report")).resolves.toEqual({
      plan: "setup",
      setup_page: `${env.APP_URL}/onboarding`,
      next_step: FINISH_SETUP,
    });
  });

  it.each<OrganizationRole>(["admin", "member"])(
    "tells the assistant of an %s with every tool that the owner has to finish the setup",
    async (role) => {
      const product = await seedReviewed();
      const { organizationId } = product;
      founder = await newFounder();
      await prisma.organizationMember.create({
        data: { organizationId, role, userId: founder.id },
      });

      for (const [name, input] of [...inputsFor(product)].filter(([tool]) => tools.has(tool))) {
        expect([name, await ask(name, input)]).toEqual([
          name,
          {
            plan: "setup",
            next_step:
              "The setup of this organization is not finished, and only its owner can finish it. This account is not the owner, so tell the founder to ask them. Then call get_started again.",
          },
        ]);
      }

      await expect(startedAt(product)).resolves.toBeNull();
      expect(sentJobs).toEqual([]);
    },
  );

  it("sends the owner to the setup when a plan ends while the assistant asks", async () => {
    const product = await seedReviewed({ onboardingStep: null });
    const { organizationId } = product;
    await subscribePaying(organizationId);
    const list =
      organizationService.listWithAccessAndLastOrganizationForUser.bind(organizationService);
    vi.spyOn(
      organizationService,
      "listWithAccessAndLastOrganizationForUser",
    ).mockImplementationOnce(async (...input) => {
      const listed = await list(...input);
      await prisma.organizationSubscription.delete({ where: { organizationId } });
      return listed;
    });

    await expect(ask("get_started")).resolves.toEqual({
      plan: "setup",
      setup_page: setupPage(product),
      next_step: FINISH_SETUP,
    });
  });

  it("is told apart from one that is set up when an account has both", async () => {
    const [waiting, searching] = [await seedReviewed(), await seedReviewed()];
    await repositories.organization.startBeta(searching.organizationId, new Date());
    const [{ slug: waitingSlug }, { slug: searchingSlug }] = [
      await organizationOf(waiting),
      await organizationOf(searching),
    ];

    const question = await ask("list_leads");

    expect(question).toMatchObject({
      status: "choose_organization",
      organizations: expect.arrayContaining([
        expect.objectContaining({ organization: waitingSlug, plan: "setup" }),
        expect.objectContaining({ organization: searchingSlug, plan: "beta" }),
      ]),
      next_step: expect.stringContaining(
        "When nobody is there to ask, make this call for each organization whose plan is beta.",
      ),
    });
    await expect(ask("get_playbook", { topic: "daily_run" })).resolves.toMatchObject({
      prompt: expect.stringContaining("each one whose plan is beta"),
    });
    await expect(ask("get_started", { organization: searchingSlug })).resolves.toMatchObject({
      organization: searchingSlug,
      plan: "beta",
    });
    await expect(ask("get_report", { organization: waitingSlug })).resolves.toEqual({
      organization: waitingSlug,
      plan: "setup",
      setup_page: setupPage(waiting),
      next_step: FINISH_SETUP,
    });
  });
});
