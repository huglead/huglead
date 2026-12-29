import { errors, httpStatus, productLimits, toneVoices } from "@huglead/shared/constants";
import {
  CampaignListResponseSchema,
  CampaignResponseSchema,
  ErrorResponseSchema,
  KeywordSuggestionsResponseSchema,
  KeywordsWithoutRoomResponseSchema,
  ProductResponseSchema,
  TargetingDraftResponseSchema,
  type CampaignDto,
  type CampaignListDto,
} from "@huglead/shared/dtos";
import type { UpdateCampaignBody } from "@huglead/shared/validators";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { licenseState } from "../../src/lib/license.js";
import {
  addCampaign,
  changeProduct,
  createProduct,
  storedProduct,
} from "../helpers/campaign-product.js";
import { failNextSend, sentJobs, settleBackgroundWork } from "../helpers/cloudflare-workers.js";
import { seedLeads } from "../helpers/engine-leads.js";
import {
  acmeIdeas,
  acmeTargets,
  answerModel,
  modelInput,
  whileNextCampaignIsChanged,
} from "../helpers/engine-profile.js";
import { memorySource, resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import {
  endPlan,
  removeSeededOrganizations,
  seedPaidOrganization,
  seedUser,
  type OrganizationRoster,
} from "../helpers/organization-roster.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

const { license, mockGetSession } = vi.hoisted(() => {
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";

  return {
    license: { read: vi.fn<typeof licenseState>(() => Promise.resolve({ status: "missing" })) },
    mockGetSession: vi.fn<() => Promise<unknown>>(),
  };
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("paid"));

vi.mock("../../src/lib/license.js", () => ({ licenseState: license.read }));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { profileConstants } = await import("../../src/engine/profile/constants.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");

const web = sessionClient(app, mockGetSession);

const INVISIBLE = "\u200B\u202E";
const CHANGE: UpdateCampaignBody = { idealCustomer: "Clinics with two chairs", name: "Dental" };

interface SeededOrganization extends OrganizationRoster {
  firstId: string;
  secondId: string;
}

interface CampaignRequest {
  body?: object;
  method: string;
  path: string;
}

let organization: SeededOrganization;
let stranger: SeededOrganization;

async function seedOrganization(): Promise<SeededOrganization> {
  const roster = await seedPaidOrganization();
  const { organizationId } = roster;
  const product = await createProduct({
    organizationId,
    name: "Acme",
    description: "Answers missed calls",
    offer: "Answers every call",
    icp: "Small studios",
    competitors: [],
    painPoints: [],
    keywords: ["late invoices"],
    targetTitles: ["Studio owner"],
    status: "ready",
  });
  const { campaignId: secondId } = await addCampaign(product, {
    name: "Clinics",
    icp: "Small clinics",
    keywords: ["missed calls"],
    targetTitles: ["Dentist"],
    createdAt: new Date(product.createdAt.getTime() + 1),
  });

  return { ...roster, firstId: product.id, secondId };
}

function requestsFor(campaignId: string): CampaignRequest[] {
  const query = `?campaign=${campaignId}`;

  return [
    { body: CHANGE, method: "PATCH", path: `/campaigns/${campaignId}` },
    { method: "POST", path: `/product/targeting-draft${query}` },
    { method: "POST", path: `/product/keyword-suggestions${query}` },
    { method: "GET", path: `/product/keywords-without-room${query}` },
    { method: "GET", path: `/messages${query}` },
    { body: { mode: "ai" }, method: "PUT", path: `/messages${query}` },
    { body: { leadId: null, text: "Hi" }, method: "POST", path: `/messages/preview${query}` },
  ];
}

function allRequestsFor(campaignId: string): CampaignRequest[] {
  return [{ method: "GET", path: "/campaigns" }, ...requestsFor(campaignId)];
}

async function send(
  { body, method, path }: CampaignRequest,
  user: SessionTestUser = organization.owner,
  organizationId: string = organization.organizationId,
): Promise<Response> {
  return web(user, method, `/organizations/${organizationId}${path}`, body);
}

async function sendList(user?: SessionTestUser): Promise<Response> {
  return send({ method: "GET", path: "/campaigns" }, user);
}

async function sendChange(
  body: object,
  { campaignId = organization.secondId, user = organization.owner, version = "" } = {},
): Promise<Response> {
  const query = version === "" ? "" : `?version=${version}`;
  return send({ body, method: "PATCH", path: `/campaigns/${campaignId}${query}` }, user);
}

async function saveFrom(
  { id, version }: Pick<CampaignDto, "id" | "version">,
  body: object,
): Promise<Response> {
  return sendChange(body, { campaignId: id, version: String(version) });
}

async function listOf(res: Response): Promise<CampaignListDto> {
  return CampaignListResponseSchema.parse(await res.json()).data;
}

async function campaignOf(res: Response): Promise<CampaignDto> {
  return CampaignResponseSchema.parse(await res.json()).data;
}

async function campaigns(): Promise<[CampaignDto, CampaignDto]> {
  const [first, second] = (await listOf(await sendList())).campaigns;

  if (first === undefined || second === undefined) {
    throw new Error("The organization has two campaigns");
  }

  return [first, second];
}

async function expectError(
  res: Response,
  [status, message]: readonly [number, string],
): Promise<void> {
  const body = ErrorResponseSchema.parse(await res.json());
  expect({ message: body.message, status: res.status }).toEqual({ message, status });
}

async function expectNotFound(res: Response): Promise<void> {
  await expect(res.json()).resolves.toEqual({ message: errors.NOT_FOUND, success: false });
  expect(res.status).toBe(httpStatus.NOT_FOUND);
}

async function allStored() {
  return prisma.product.findMany({
    include: { campaigns: { orderBy: { id: "asc" } } },
    orderBy: { id: "asc" },
    where: { organizationId: { in: [organization.organizationId, stranger.organizationId] } },
  });
}

async function storedCampaign(campaignId: string) {
  return prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
}

async function searchFor(campaignId: string, phrases: readonly string[]): Promise<void> {
  const product = await storedProduct(organization.firstId, campaignId);

  for (const phrase of phrases) {
    await subscribeProduct(
      {
        kind: "asking",
        origin: "planned",
        product,
        source: "linkedin",
        spec: { type: "phrase", phrase },
      },
      new Date(),
      memorySource().sources,
    );
  }
}

beforeEach(async () => {
  installFetchRoutes();
  await resetEngine();
  organization = await seedOrganization();
  stranger = await seedOrganization();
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

describe("who may read and change the campaigns of an organization (integration)", () => {
  const forbidden = [httpStatus.FORBIDDEN, errors.FORBIDDEN] as const;
  const unpaid = [httpStatus.PAYMENT_REQUIRED, errors.ORGANIZATION_ACCESS_RESTRICTED] as const;

  it.each([
    { caller: "owner", isPaid: true, reading: null, writing: null },
    { caller: "admin", isPaid: true, reading: null, writing: null },
    { caller: "member", isPaid: true, reading: null, writing: forbidden },
    { caller: "owner", isPaid: false, reading: null, writing: null },
    { caller: "admin", isPaid: false, reading: unpaid, writing: unpaid },
    { caller: "member", isPaid: false, reading: unpaid, writing: unpaid },
  ] as const)(
    "lets the $caller of an organization that is paid ($isPaid) do only what the role allows",
    async ({ caller, isPaid, reading, writing }) => {
      const user = organization[caller];

      if (!isPaid) {
        await endPlan(organization);
      }

      const before = await allStored();
      const readAnswer = await sendList(user);

      if (reading === null) {
        const { campaigns: listed } = await listOf(readAnswer);
        expect(listed.map(({ id }) => id)).toEqual([organization.firstId, organization.secondId]);
      } else {
        await expectError(readAnswer, reading);
      }

      const writeAnswer = await sendChange(CHANGE, { user });

      if (writing === null) {
        await expect(campaignOf(writeAnswer)).resolves.toMatchObject(CHANGE);
        await expect(storedCampaign(organization.secondId)).resolves.toMatchObject({
          icp: CHANGE.idealCustomer,
          name: CHANGE.name,
        });
      } else {
        await expectError(writeAnswer, writing);
        await expect(allStored()).resolves.toEqual(before);
      }
    },
  );

  it("lets a member ask the AI for no campaign", async () => {
    const model = answerModel({});
    const asking = requestsFor(organization.secondId).filter(
      ({ method, path }) => method === "POST" && path.startsWith("/product"),
    );
    expect(asking).toHaveLength(2);

    for (const request of asking) {
      await expectError(await send(request, organization.member), forbidden);
    }

    expect(model).toEqual([]);
  });

  it("answers people of other organizations as if there were no such organization", async () => {
    const before = await allStored();
    const outsiders = [stranger.owner, stranger.admin, stranger.member, await seedUser()];

    for (const user of outsiders) {
      for (const request of allRequestsFor(organization.secondId)) {
        await expectNotFound(await send(request, user));
        await expectNotFound(await send(request, user, randomUUID()));
      }
    }

    await expect(allStored()).resolves.toEqual(before);
  });

  it("answers for a campaign of another organization exactly as for an unknown one", async () => {
    const model = answerModel({});
    const before = await allStored();

    for (const campaignId of [stranger.firstId, stranger.secondId, randomUUID()]) {
      for (const request of requestsFor(campaignId)) {
        await expectNotFound(await send(request));
      }
    }

    await expect(allStored()).resolves.toEqual(before);
    expect(model).toEqual([]);
    expect(sentJobs).toEqual([]);
  });

  it("answers a signed-out caller with 401 everywhere", async () => {
    const before = await allStored();
    mockGetSession.mockResolvedValue(null);

    for (const { body, method, path } of allRequestsFor(organization.secondId)) {
      const res = await app.request(`/api/organizations/${organization.organizationId}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body && JSON.stringify(body),
      });

      await expectError(res, [httpStatus.UNAUTHORIZED, errors.UNAUTHORIZED]);
    }

    await expect(allStored()).resolves.toEqual(before);
  });

  it("answers everyone with 404 once the organization is deleted", async () => {
    await prisma.organization.update({
      where: { id: organization.organizationId },
      data: { deletedAt: new Date() },
    });
    const before = await allStored();

    for (const user of [organization.owner, organization.admin, organization.member]) {
      for (const request of allRequestsFor(organization.secondId)) {
        await expectNotFound(await send(request, user));
      }
    }

    await expect(allStored()).resolves.toEqual(before);
  });

  it("answers a malformed campaign id with 400", async () => {
    for (const request of requestsFor("second")) {
      await expectError(await send(request), [httpStatus.BAD_REQUEST, errors.INVALID_DATA]);
    }
  });
});

describe("GET /api/organizations/{organizationId}/campaigns (integration)", () => {
  it("answers exactly the public fields, oldest first, with how many may be active", async () => {
    await changeProduct(organization.firstId, {
      campaignGoal: "a goal from the past",
      tone: "a tone from the past",
    });
    const [first, second] = [organization.firstId, organization.secondId].map(async (id) => {
      const { createdAt } = await storedCampaign(id);
      return createdAt.toISOString();
    });

    await expect(listOf(await sendList())).resolves.toEqual({
      activeLimit: 2,
      campaigns: [
        {
          id: organization.firstId,
          name: "Main campaign",
          state: "starting",
          isPausedByLimit: false,
          idealCustomer: "Small studios",
          targetTitles: ["Studio owner"],
          targetIndustries: [],
          targetLocations: [],
          targetCompanyTypes: [],
          targetCompanySizes: [],
          exclusions: [],
          keywords: ["late invoices"],
          keywordSuggestions: [],
          trackedEvents: ["funding"],
          campaignGoal: null,
          tone: null,
          painPoints: [],
          leadCount: 0,
          version: 0,
          createdAt: await first,
        },
        {
          id: organization.secondId,
          name: "Clinics",
          state: "starting",
          isPausedByLimit: false,
          idealCustomer: "Small clinics",
          targetTitles: ["Dentist"],
          targetIndustries: [],
          targetLocations: [],
          targetCompanyTypes: [],
          targetCompanySizes: [],
          exclusions: [],
          keywords: ["missed calls"],
          keywordSuggestions: [],
          trackedEvents: ["funding"],
          campaignGoal: null,
          tone: null,
          painPoints: [],
          leadCount: 0,
          version: 0,
          createdAt: await second,
        },
      ],
    });
  });

  it("answers no limit for active campaigns with a valid license key", async () => {
    license.read.mockResolvedValueOnce({ status: "valid" });

    await expect(listOf(await sendList())).resolves.toMatchObject({ activeLimit: null });
  });

  it("says of each campaign whether it searches already, and how many leads it shows", async () => {
    const product = await storedProduct(organization.firstId);
    const { campaignId: pausedId } = await addCampaign(product, { status: "paused" });
    await searchFor(organization.firstId, ["late invoices"]);
    await searchFor(pausedId, ["quiet words"]);
    await seedLeads(product, 2, "ready");
    await seedLeads(product, 1, "rejected");
    const second = await storedProduct(organization.firstId, organization.secondId);
    await seedLeads(second, 1, "won");
    await seedLeads(second, 3, "hidden");

    const { campaigns: listed } = await listOf(await sendList());

    expect(listed.map(({ id, leadCount, state }) => ({ id, leadCount, state }))).toEqual([
      { id: organization.firstId, leadCount: 2, state: "active" },
      { id: organization.secondId, leadCount: 1, state: "starting" },
      { id: pausedId, leadCount: 0, state: "paused" },
    ]);
  });

  it("lists none for an organization without a product", async () => {
    await prisma.product.deleteMany({ where: { organizationId: organization.organizationId } });

    await expect(listOf(await sendList())).resolves.toEqual({ activeLimit: 2, campaigns: [] });
    await expectNotFound(await sendChange(CHANGE));
  });
});

describe("PATCH /api/organizations/{organizationId}/campaigns/{campaignId} (integration)", () => {
  const taken = [httpStatus.CONFLICT, errors.CAMPAIGN_NAME_TAKEN] as const;
  const changedMeanwhile = [httpStatus.PRECONDITION_FAILED, errors.CAMPAIGN_CHANGED] as const;
  const building = [httpStatus.CONFLICT, errors.PRODUCT_BUILDING] as const;

  it("changes every setting of the one campaign, and nothing of the company or the other", async () => {
    const settings: UpdateCampaignBody = {
      name: "Dental clinics",
      idealCustomer: "Clinics with two chairs",
      targetTitles: ["Practice manager"],
      targetIndustries: ["Healthcare"],
      targetLocations: ["Germany"],
      targetCompanyTypes: ["Private company"],
      targetCompanySizes: ["1-10"],
      exclusions: ["recruiters"],
      keywords: ["no show patients"],
      trackedEvents: ["job_change"],
      campaignGoal: "conversations",
      tone: "direct",
      painPoints: ["patients don't show up"],
    };
    const before = await storedProduct(organization.firstId);

    const res = await sendChange({ ...settings, description: "Something else", status: "paused" });

    const answered = await campaignOf(res);
    expect(answered).toMatchObject({ ...settings, id: organization.secondId, version: 1 });
    await expect(campaigns()).resolves.toMatchObject([{ version: 0 }, answered]);
    await expect(storedProduct(organization.firstId)).resolves.toEqual(before);
    await expect(storedCampaign(organization.secondId)).resolves.toMatchObject({
      status: "active",
      voice: toneVoices.direct,
    });
  });

  it("changes the first campaign, which the product route shows too", async () => {
    const change = { idealCustomer: "Agencies", painPoints: ["clients pay late"], tone: "direct" };

    const res = await sendChange(change, { campaignId: organization.firstId });

    await expect(campaignOf(res)).resolves.toMatchObject(change);
    const product = await send({ method: "GET", path: "/product" });
    expect(ProductResponseSchema.parse(await product.json()).data).toMatchObject({
      ...change,
      name: "Acme",
    });
    await expect(storedCampaign(organization.secondId)).resolves.toMatchObject({
      icp: "Small clinics",
    });
  });

  it.each<[string, object]>([
    ["an empty ideal customer", { idealCustomer: "" }],
    [
      "an ideal customer that is too long",
      { idealCustomer: "a".repeat(productLimits.idealCustomer.MAX_LENGTH + 1) },
    ],
    ["an empty name", { name: " " }],
    ["an invisible name", { name: INVISIBLE }],
    ["a name of 61 characters", { name: "a".repeat(61) }],
    ["only fields of the company", { description: "Something else", offer: "Something else" }],
    ["nothing", {}],
  ])("refuses %s, and stores nothing", async (_case, body) => {
    const before = await allStored();

    await expectError(await sendChange(body), [httpStatus.BAD_REQUEST, errors.INVALID_DATA]);
    await expect(allStored()).resolves.toEqual(before);
  });

  it("refuses the name of another campaign of the product, whatever its case", async () => {
    const before = await allStored();

    await expectError(await sendChange({ name: " main CAMPAIGN " }), taken);
    await expect(allStored()).resolves.toEqual(before);

    const longest = "a".repeat(60);
    await expect(campaignOf(await sendChange({ name: longest }))).resolves.toMatchObject({
      name: longest,
    });
    await expect(campaignOf(await sendChange({ name: "CLINICS" }))).resolves.toMatchObject({
      name: "CLINICS",
    });
    await expect(campaignOf(await sendChange({ name: "clinics" }))).resolves.toMatchObject({
      name: "clinics",
    });
  });

  it.each([
    ["Dental", "Dental"],
    ["Dental", "DENTAL"],
    ["\u00C9lan", "\u00E9lan"],
  ])(
    "refuses the name %s that another campaign gets at that moment as %s",
    async (name, theirs) => {
      whileNextCampaignIsChanged(async () =>
        prisma.campaign.update({ where: { id: organization.firstId }, data: { name: theirs } }),
      );

      await expectError(await sendChange({ name }), taken);
      await expect(storedCampaign(organization.secondId)).resolves.toMatchObject({
        name: "Clinics",
      });
    },
  );

  it("gives a name to only one of two campaigns that ask for it at once", async () => {
    const { firstId, secondId } = organization;

    const answers = await Promise.all([
      sendChange({ name: "\u00C9lan" }, { campaignId: firstId }),
      sendChange({ name: "\u00E9LAN" }, { campaignId: secondId }),
    ]);

    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.OK,
      httpStatus.CONFLICT,
    ]);
    const names = (await campaigns()).map(({ name }) => name.toLowerCase());
    expect(names.filter((name) => name === "\u00E9lan")).toHaveLength(1);
  });

  it("stores one of two saves made at once from the same version, and refuses the other", async () => {
    const [, second] = await campaigns();
    const lists = [["mine"], ["theirs"]];

    const answers = await Promise.all(
      lists.map(async (keywords) => saveFrom(second, { keywords })),
    );

    const [won, lost] = answers[0]?.status === httpStatus.OK ? answers : answers.toReversed();
    expect(lost?.status).toBe(httpStatus.PRECONDITION_FAILED);
    const saved = await campaignOf(won ?? Response.error());
    expect(lists).toContainEqual(saved.keywords);
    await expectError(await saveFrom(second, { keywords: ["late"] }), changedMeanwhile);
    const both = { keywords: ["mine", "theirs"] };
    await expect(campaignOf(await saveFrom(saved, both))).resolves.toMatchObject(both);
  });

  it("keeps both of two changes to different campaigns, and one to the company, saved at once", async () => {
    const [first, second] = await campaigns();
    const answers = await Promise.all([
      saveFrom(first, { keywords: ["of the first"] }),
      saveFrom(second, { keywords: ["of the second"] }),
      send({ body: { name: "Acme again" }, method: "PATCH", path: "/product" }),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([
      httpStatus.OK,
      httpStatus.OK,
      httpStatus.OK,
    ]);
    await expect(campaigns()).resolves.toMatchObject([
      { keywords: ["of the first"] },
      { keywords: ["of the second"] },
    ]);
    await expect(storedProduct(organization.firstId)).resolves.toMatchObject({
      name: "Acme again",
    });
  });

  it("keeps a change of the company that is saved right after the campaign was read", async () => {
    const [, second] = await campaigns();
    whileNextCampaignIsChanged(async () =>
      send({ body: { offer: "Another offer" }, method: "PATCH", path: "/product" }),
    );

    await expect(campaignOf(await saveFrom(second, CHANGE))).resolves.toMatchObject(CHANGE);
    await expect(storedProduct(organization.firstId)).resolves.toMatchObject({
      offer: "Another offer",
    });
  });

  it("refuses a change while the profile is being built, also one that starts at that moment", async () => {
    await changeProduct(organization.firstId, { status: "building" });
    await expectError(await sendChange(CHANGE), building);

    await changeProduct(organization.firstId, { status: "ready" });
    whileNextCampaignIsChanged(async () =>
      changeProduct(organization.firstId, { status: "building" }),
    );
    await expectError(await sendChange(CHANGE), building);

    await expect(storedCampaign(organization.secondId)).resolves.toMatchObject({
      icp: "Small clinics",
      name: "Clinics",
    });
  });

  it("is not blocked by a build that stalled", async () => {
    const updatedAt = new Date(Date.now() - profileConstants.buildStalledAfterMs);
    await prisma.product.update({
      where: { id: organization.firstId },
      data: { status: "building", updatedAt },
    });

    await expect(campaignOf(await sendChange(CHANGE))).resolves.toMatchObject(CHANGE);
    await expect(storedProduct(organization.firstId)).resolves.toMatchObject({
      status: "building",
    });
  });

  it("starts the signals at once for a campaign whose company is still in onboarding", async () => {
    await changeProduct(organization.firstId, { onboardingStep: "signals" });

    const res = await sendChange({ trackedEvents: ["job_change"] });

    expect(res.status).toBe(httpStatus.OK);
    expect(sentJobs).toEqual([
      {
        type: "events.plan",
        campaignId: organization.secondId,
        productId: organization.firstId,
      },
    ]);
  });

  it("keeps the settings as they were when the engine cannot be told", async () => {
    const { firstId, secondId } = organization;
    await searchFor(secondId, ["planned long ago"]);
    await prisma.productQuery.updateMany({
      where: { campaignId: secondId },
      data: { createdAt: new Date(0) },
    });
    const before = await storedProduct(firstId);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    failNextSend(new Error("Queue is down"));

    const res = await sendChange({ keywords: ["unpaid bills"], targetTitles: ["Owner"] });

    expect(res.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    await expect(storedCampaign(secondId)).resolves.toMatchObject({
      keywords: ["missed calls"],
      targetTitles: ["Dentist"],
    });
    await expect(storedProduct(firstId)).resolves.toEqual(before);
  });

  it("fails when the campaign keeps changing", async () => {
    const before = await allStored();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(repositories.campaign, "updateIfUnchanged").mockResolvedValue(null);

    await expectError(await sendChange(CHANGE), [
      httpStatus.INTERNAL_SERVER_ERROR,
      errors.INTERNAL_SERVER_ERROR,
    ]);
    await expect(allStored()).resolves.toEqual(before);
  });
});

describe("help with the settings of one campaign (integration)", () => {
  async function draftFor(query: string) {
    const res = await send({ method: "POST", path: `/product/targeting-draft${query}` });
    return TargetingDraftResponseSchema.parse(await res.json()).data;
  }

  async function suggestFor(query: string) {
    const res = await send({ method: "POST", path: `/product/keyword-suggestions${query}` });
    return KeywordSuggestionsResponseSchema.parse(await res.json()).data;
  }

  async function withoutRoomFor(query: string) {
    const res = await send(
      { method: "GET", path: `/product/keywords-without-room${query}` },
      organization.member,
    );
    return KeywordsWithoutRoomResponseSchema.parse(await res.json()).data;
  }

  it("writes the targets for the campaign that is asked for, else for the first", async () => {
    const model = answerModel({});
    const before = await allStored();

    for (const query of ["", `?campaign=${organization.secondId}`]) {
      await expect(draftFor(query)).resolves.toMatchObject({
        draft: { targetTitles: acmeTargets.titles },
        status: "written",
      });
    }

    const inputs = await Promise.all(model.map(async (request) => modelInput(request)));
    expect(inputs).toMatchObject([
      { ideal_customer: "Small studios" },
      { ideal_customer: "Small clinics" },
    ]);
    await expect(allStored()).resolves.toEqual(before);
  });

  it("counts the drafts for all campaigns of a person together", async () => {
    answerModel({});
    const queries = ["", `?campaign=${organization.secondId}`];

    for (const query of [...queries, ...queries, ""]) {
      await expect(draftFor(query)).resolves.toMatchObject({ status: "written" });
    }

    for (const query of queries) {
      await expect(draftFor(query)).resolves.toEqual({
        reason: "limit_reached",
        status: "refused",
      });
    }
  });

  it("stores the keyword ideas with the campaign that is asked for, else with the first", async () => {
    const model = answerModel({});

    await expect(suggestFor(`?campaign=${organization.secondId}`)).resolves.toMatchObject({
      added: 2,
      product: { keywordSuggestions: acmeIdeas.suggestions, keywords: ["missed calls"] },
      status: "found",
    });
    await expect(campaigns()).resolves.toMatchObject([
      { keywordSuggestions: [] },
      { keywordSuggestions: acmeIdeas.suggestions, version: 0 },
    ]);

    await expect(suggestFor("")).resolves.toMatchObject({
      product: { keywordSuggestions: acmeIdeas.suggestions, keywords: ["late invoices"] },
    });
    const inputs = await Promise.all(model.map(async (request) => modelInput(request)));
    expect(inputs).toMatchObject([
      { ideal_customer: "Small clinics", known_phrases: ["missed calls"] },
      { ideal_customer: "Small studios", known_phrases: ["late invoices"] },
    ]);
  });

  it("adds to the ideas what was saved for the same campaign during the call", async () => {
    answerModel(
      {},
      {},
      {
        ideas: async () => {
          await sendChange({ keywords: ["first idea"] });
          await sendChange({ keywords: ["other words"] }, { campaignId: organization.firstId });
          return { suggestions: ["first idea", "second idea"] };
        },
      },
    );

    await expect(suggestFor(`?campaign=${organization.secondId}`)).resolves.toMatchObject({
      added: 1,
      product: { keywordSuggestions: ["second idea"], keywords: ["first idea"] },
    });
  });

  it("names the keywords without room of the campaign that is asked for, else of the first", async () => {
    await searchFor(
      organization.secondId,
      Array.from(
        { length: profileConstants.trackingLimits.linkedin },
        (_, index) => `planned phrase ${String(index)}`,
      ),
    );

    await expect(withoutRoomFor(`?campaign=${organization.secondId}`)).resolves.toEqual([
      { keyword: "missed calls", sources: ["linkedin"] },
    ]);
    await expect(withoutRoomFor("")).resolves.toEqual([]);
    await expect(withoutRoomFor(`?campaign=${organization.firstId}`)).resolves.toEqual([]);
  });
});
