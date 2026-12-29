import { CampaignStatus, type Prisma } from "@huglead/db";
import { errors, httpStatus, limits, productLimits, time } from "@huglead/shared/constants";
import {
  type CampaignDto,
  CampaignListResponseSchema,
  CampaignResponseSchema,
  type CreatedCampaignDto,
  CreatedCampaignResponseSchema,
  ErrorResponseSchema,
  MessageStyleResponseSchema,
} from "@huglead/shared/dtos";
import type { CreateCampaignBody } from "@huglead/shared/validators";
import fc from "fast-check";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { licenseState } from "../../src/lib/license.js";
import { addCampaign, changeProduct, createProduct } from "../helpers/campaign-product.js";
import {
  failNextSend,
  jobDelays,
  sentJobs,
  settleBackgroundWork,
} from "../helpers/cloudflare-workers.js";
import {
  acmeTargets,
  acmeWords,
  answerModel,
  modelInput,
  questionsIn,
  vendorFailure,
} from "../helpers/engine-profile.js";
import { resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
  seedUser,
} from "../helpers/organization-roster.js";
import { sessionClient, type SessionTestUser } from "../helpers/session-client.js";

type License = Awaited<ReturnType<typeof licenseState>>;

const { license, mockGetSession } = vi.hoisted(() => {
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";

  return {
    license: { read: vi.fn<typeof licenseState>() },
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
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { engineConstants } = await import("../../src/engine/constants.js");
const { sendOwedCampaignStarts } = await import("../../src/engine/campaign-starts.js");
const { campaignService } = await import("../../src/services/index.js");

const web = sessionClient(app, mockGetSession);

const DENTAL: CreateCampaignBody = {
  name: "Dental",
  idealCustomer: "Owners of small dental clinics",
};
const SUGGESTED = {
  targetTitles: acmeTargets.titles,
  targetIndustries: ["Design"],
  targetLocations: ["Europe", "Germany"],
  targetCompanyTypes: ["Private company"],
  targetCompanySizes: ["1-10", "11-50"],
  keywords: acmeWords.keywords,
  keywordSuggestions: acmeWords.suggestions,
  exclusions: acmeWords.exclusions,
};
const NO_TARGETS = {
  targetTitles: [],
  targetIndustries: [],
  targetLocations: [],
  targetCompanyTypes: [],
  targetCompanySizes: [],
};
const RIVAL = {
  name: "Rival",
  domain: "rival.example",
  linkedinUrl: null,
  xHandle: null,
  logoUrl: null,
};
const NO_WORDS = { keywords: [], keywordSuggestions: [], exclusions: [] };
const NAME_TAKEN = [httpStatus.CONFLICT, errors.CAMPAIGN_NAME_TAKEN] as const;
const FULL = [httpStatus.CONFLICT, errors.CAMPAIGN_LIMIT_REACHED] as const;
const NO_ACTIVE_PLACE = [httpStatus.CONFLICT, errors.ACTIVE_CAMPAIGN_LIMIT_REACHED] as const;
const NOT_SET_UP = [httpStatus.CONFLICT, errors.CONFLICT] as const;
const BUILDING = [httpStatus.CONFLICT, errors.PRODUCT_BUILDING] as const;
const FORBIDDEN = [httpStatus.FORBIDDEN, errors.FORBIDDEN] as const;
const UNPAID = [httpStatus.PAYMENT_REQUIRED, errors.ORGANIZATION_ACCESS_RESTRICTED] as const;
const NOT_FOUND = [httpStatus.NOT_FOUND, errors.NOT_FOUND] as const;
const MALFORMED = [httpStatus.BAD_REQUEST, errors.INVALID_DATA] as const;

const withoutLicense: License[] = [
  { status: "missing" },
  { status: "expired", expiresOn: "2026-03-01" },
  { status: "invalid", expiresOn: null },
];

interface SeededOrganization extends OrganizationRoster {
  productId: string;
}

let organization: SeededOrganization;
let stranger: SeededOrganization;

async function seedOrganization(): Promise<SeededOrganization> {
  const roster = await seedPaidOrganization();
  const { id: productId } = await createProduct({
    organizationId: roster.organizationId,
    name: "Acme",
    description: "Answers missed calls",
    offer: "Answers every call",
    icp: "Small studios",
    campaignGoal: "meetings",
    competitors: [RIVAL],
    painPoints: ["calls go to voicemail"],
    exclusions: ["students"],
    keywords: ["late invoices"],
    keywordSuggestions: ["unpaid bill"],
    targetTitles: ["Studio owner"],
    tone: "direct",
    trackedEvents: ["funding", "job_change"],
    status: "ready",
  });

  return { ...roster, productId };
}

async function seedCampaign(
  data: Partial<Prisma.CampaignUncheckedCreateInput> = {},
  { organizationId, productId: id }: SeededOrganization = organization,
): Promise<string> {
  const { campaignId } = await addCampaign({ id, organizationId }, data);
  return campaignId;
}

async function create(
  body: object = DENTAL,
  user: SessionTestUser = organization.owner,
  organizationId: string = organization.organizationId,
): Promise<Response> {
  return web(user, "POST", `/organizations/${organizationId}/campaigns`, body);
}

async function setStatus(
  campaignId: string,
  status: string,
  user: SessionTestUser = organization.owner,
  organizationId: string = organization.organizationId,
): Promise<Response> {
  const path = `/organizations/${organizationId}/campaigns/${campaignId}/status`;
  return web(user, "PUT", path, { status });
}

async function createdBy(res: Response): Promise<CreatedCampaignDto> {
  expect(res.status).toBe(httpStatus.CREATED);
  return CreatedCampaignResponseSchema.parse(await res.json()).data;
}

async function campaignOf(res: Response): Promise<CampaignDto> {
  expect(res.status).toBe(httpStatus.OK);
  return CampaignResponseSchema.parse(await res.json()).data;
}

async function listed(): Promise<CampaignDto[]> {
  const path = `/organizations/${organization.organizationId}/campaigns`;
  const res = await web(organization.member, "GET", path);
  return CampaignListResponseSchema.parse(await res.json()).data.campaigns;
}

async function expectError(
  res: Response,
  [status, message]: readonly [number, string],
): Promise<void> {
  const body = ErrorResponseSchema.parse(await res.json());
  expect({ message: body.message, status: res.status }).toEqual({ message, status });
}

async function allStored() {
  return prisma.product.findMany({
    include: { campaigns: { orderBy: { id: "asc" } } },
    orderBy: { id: "asc" },
    where: { organizationId: { in: [organization.organizationId, stranger.organizationId] } },
  });
}

async function activeCount(): Promise<number> {
  return prisma.campaign.count({
    where: { organizationId: organization.organizationId, status: CampaignStatus.active },
  });
}

beforeEach(async () => {
  license.read.mockReset().mockResolvedValue({ status: "missing" });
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

describe("who may create, pause and resume campaigns (integration)", () => {
  it.each(["owner", "admin"] as const)("lets the %s of a paying organization", async (caller) => {
    answerModel({});
    const user = organization[caller];

    const { campaign } = await createdBy(await create(DENTAL, user));
    await expect(campaignOf(await setStatus(campaign.id, "paused", user))).resolves.toMatchObject({
      id: campaign.id,
      state: "paused",
    });
    await expect(campaignOf(await setStatus(campaign.id, "active", user))).resolves.toMatchObject({
      id: campaign.id,
      state: "starting",
    });
  });

  it.each([
    { caller: "member", expected: FORBIDDEN, isPaid: true },
    { caller: "owner", expected: UNPAID, isPaid: false },
    { caller: "admin", expected: UNPAID, isPaid: false },
    { caller: "member", expected: UNPAID, isPaid: false },
  ] as const)(
    "refuses the $caller of an organization that is paid ($isPaid), and changes nothing",
    async ({ caller, expected, isPaid }) => {
      const model = answerModel({});
      const paused = await seedCampaign({ status: "paused" });

      if (!isPaid) {
        await endPlan(organization);
      }

      const before = await allStored();
      const user = organization[caller];

      await expectError(await create(DENTAL, user), expected);
      await expectError(await setStatus(organization.productId, "paused", user), expected);
      await expectError(await setStatus(paused, "active", user), expected);
      await expect(allStored()).resolves.toEqual(before);
      expect(model).toEqual([]);
      expect(sentJobs).toEqual([]);
    },
  );

  it("answers a signed-out caller with 401", async () => {
    const before = await allStored();
    mockGetSession.mockResolvedValue(null);
    const path = `/api/organizations/${organization.organizationId}/campaigns`;
    const requests = [
      [path, "POST", DENTAL],
      [`${path}/${organization.productId}/status`, "PUT", { status: "paused" }],
    ] as const;

    for (const [url, method, body] of requests) {
      const res = await app.request(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      await expectError(res, [httpStatus.UNAUTHORIZED, errors.UNAUTHORIZED]);
    }

    await expect(allStored()).resolves.toEqual(before);
  });

  it("answers people of other organizations as if there were no such organization", async () => {
    const model = answerModel({});
    const before = await allStored();

    for (const user of [stranger.owner, stranger.admin, stranger.member, await seedUser()]) {
      for (const organizationId of [organization.organizationId, randomUUID()]) {
        await expectError(await create(DENTAL, user, organizationId), NOT_FOUND);
        await expectError(
          await setStatus(organization.productId, "paused", user, organizationId),
          NOT_FOUND,
        );
      }
    }

    await expect(allStored()).resolves.toEqual(before);
    expect(model).toEqual([]);
  });

  it("answers for a campaign of another organization exactly as for an unknown one", async () => {
    const paused = await seedCampaign({ status: "paused" }, stranger);
    const before = await allStored();

    for (const campaignId of [stranger.productId, paused, randomUUID()]) {
      await expectError(await setStatus(campaignId, "paused"), NOT_FOUND);
      await expectError(await setStatus(campaignId, "active"), NOT_FOUND);
    }

    await expect(allStored()).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);
  });

  it.each([
    ["is being built", { status: "building" }, BUILDING],
    ["needs a description", { status: "needs_description" }, NOT_SET_UP],
    ["is not through the onboarding", { onboardingStep: "payment" }, NOT_SET_UP],
  ] as const)(
    "refuses both while the profile %s, and changes nothing",
    async (_state, data, expected) => {
      const model = answerModel({});
      const paused = await seedCampaign({ status: "paused" });
      await changeProduct(organization.productId, data);
      const before = await allStored();

      await expectError(await create(), expected);
      await expectError(await setStatus(organization.productId, "paused"), expected);
      await expectError(await setStatus(paused, "active"), expected);
      await expect(allStored()).resolves.toEqual(before);
      expect(model).toEqual([]);
      expect(sentJobs).toEqual([]);
    },
  );

  it("refuses to create a campaign for an organization without a profile", async () => {
    await prisma.product.delete({ where: { id: organization.productId } });

    await expectError(await create(), NOT_SET_UP);
    await expectError(await setStatus(organization.productId, "active"), NOT_FOUND);
  });
});

describe("POST /api/organizations/{organizationId}/campaigns (integration)", () => {
  it("creates the campaign with suggestions, and what it copies from the first one", async () => {
    const model = answerModel({});

    const { campaign, suggested } = await createdBy(await create());

    expect(suggested).toBe(true);
    expect(campaign).toEqual({
      ...SUGGESTED,
      id: campaign.id,
      name: DENTAL.name,
      state: "starting",
      isPausedByLimit: false,
      idealCustomer: DENTAL.idealCustomer,
      campaignGoal: "meetings",
      painPoints: ["calls go to voicemail"],
      tone: "direct",
      trackedEvents: ["funding", "job_change"],
      leadCount: 0,
      version: 0,
      createdAt: campaign.createdAt,
    });
    await expect(listed()).resolves.toMatchObject([{ name: "Main campaign" }, campaign]);

    await expect(questionsIn(model)).resolves.toEqual(
      expect.arrayContaining(["customer_targets", "customer_words"]),
    );
    const inputs = await Promise.all(model.map(async (request) => modelInput(request)));
    expect(inputs).toHaveLength(2);

    for (const input of inputs) {
      expect(input).toMatchObject({
        competitors: ["Rival"],
        ideal_customer: DENTAL.idealCustomer,
        pain_points: ["calls go to voicemail"],
      });
    }
  });

  it("starts with the messages of the first one, which later changes there don't reach", async () => {
    answerModel({});
    const styleOf = async (query: string) => {
      const path = `/organizations/${organization.organizationId}/messages${query}`;
      return MessageStyleResponseSchema.parse(
        await (await web(organization.owner, "GET", path)).json(),
      ).data;
    };
    const saveFirst = async (text: string) =>
      web(organization.owner, "PUT", `/organizations/${organization.organizationId}/messages`, {
        mode: "template",
        text,
      });
    await saveFirst("Do clients pay you late?");

    const { campaign } = await createdBy(await create());
    await saveFirst("Who answers your phone?");

    await expect(styleOf(`?campaign=${campaign.id}`)).resolves.toMatchObject({
      mode: "template",
      text: "Do clients pay you late?",
    });
    await expect(styleOf("")).resolves.toMatchObject({ text: "Who answers your phone?" });
  });

  it("starts the search after the quiet wait", async () => {
    answerModel({});

    const { campaign } = await createdBy(await create());

    expect(sentJobs).toMatchObject([
      { type: "campaign.start", campaignId: campaign.id, productId: organization.productId },
    ]);
    expect(sentJobs.map((job) => jobDelays.get(job))).toEqual([time.TWO_MINUTES / time.ONE_SECOND]);
  });

  it("creates it also when the start can't be sent, which the five-minute job makes up for", async () => {
    answerModel({});
    failNextSend(new Error("Queue is down"));

    const { campaign } = await createdBy(await create());

    expect(campaign.state).toBe("starting");
    expect(sentJobs).toEqual([]);
    await sendOwedCampaignStarts(
      new Date(Date.now() + engineConstants.campaignStarts.unchangedForMs),
    );
    expect(sentJobs).toContainEqual(
      expect.objectContaining({ type: "campaign.start", campaignId: campaign.id }),
    );
  });

  it.each([
    ["the targets fail", { targets: vendorFailure(500, "DOWN") }, NO_TARGETS, false],
    ["the targets name nobody", { targets: { ...acmeTargets, titles: [] } }, NO_TARGETS, false],
    ["the keywords fail", { words: vendorFailure(500, "DOWN") }, NO_WORDS, true],
    ["there are no keywords", { words: { ...acmeWords, keywords: [] } }, NO_WORDS, true],
    [
      "both answers come too late",
      {
        targets: async () => Promise.reject(new DOMException("Too late", "TimeoutError")),
        words: async () => Promise.reject(new DOMException("Too late", "TimeoutError")),
      },
      { ...NO_TARGETS, ...NO_WORDS },
      false,
    ],
  ])("keeps the campaign when %s, and leaves only that empty", async (...input) => {
    const [, answers, empty, suggested] = input;
    const model = answerModel({}, undefined, answers);

    const created = await createdBy(await create());

    expect(created).toMatchObject({
      campaign: { ...SUGGESTED, ...empty, name: DENTAL.name, state: "starting" },
      suggested,
    });
    expect(model).toHaveLength(2);
  });

  it("asks no AI once the person's drafts of today are used up, and creates it anyway", async () => {
    const model = answerModel({});
    const draft = `/organizations/${organization.organizationId}/product/targeting-draft`;
    license.read.mockResolvedValue({ status: "valid" });

    for (let count = 0; count < 5; count += 1) {
      await web(organization.owner, "POST", draft);
    }

    model.length = 0;

    await expect(createdBy(await create())).resolves.toMatchObject({
      campaign: { ...NO_TARGETS, ...NO_WORDS, state: "starting" },
      suggested: false,
    });
    expect(model).toEqual([]);
  });

  it("creates it without suggestions when no key for the AI is set", async () => {
    const model = answerModel({});
    vi.spyOn(env, "OPENROUTER_API_KEY", "get").mockReturnValue(undefined);

    await expect(createdBy(await create())).resolves.toMatchObject({ suggested: false });
    expect(model).toEqual([]);
  });

  it.each([
    ["no name", { idealCustomer: "Dentists" }],
    ["an empty name", { ...DENTAL, name: "  " }],
    ["an invisible name", { ...DENTAL, name: "\u200B" }],
    [
      "a name that is too long",
      { ...DENTAL, name: "a".repeat(productLimits.campaignName.MAX_LENGTH + 1) },
    ],
    ["no ideal customer", { name: "Dental" }],
    ["an empty ideal customer", { ...DENTAL, idealCustomer: " " }],
    [
      "an ideal customer that is too long",
      { ...DENTAL, idealCustomer: "a".repeat(productLimits.idealCustomer.MAX_LENGTH + 1) },
    ],
  ])("refuses %s", async (_problem, body) => {
    const model = answerModel({});
    const before = await allStored();

    await expectError(await create(body), MALFORMED);
    await expect(allStored()).resolves.toEqual(before);
    expect(model).toEqual([]);
  });

  it("refuses a taken name, whatever its case, before it asks the AI", async () => {
    const model = answerModel({});
    await seedCampaign({ name: "\u00C9lan Dental" });
    const before = await allStored();

    await expectError(await create({ ...DENTAL, name: " \u00E9LAN dental " }), NAME_TAKEN);
    await expect(allStored()).resolves.toEqual(before);
    expect(model).toEqual([]);
  });

  it("creates the last of 20 campaigns, and refuses the 21st before it asks the AI", async () => {
    const model = answerModel({});

    for (let count = 2; count < limits.MAX_CAMPAIGNS; count += 1) {
      await seedCampaign({ status: "paused" });
    }

    await createdBy(await create());
    model.length = 0;
    const before = await allStored();

    await expectError(await create({ ...DENTAL, name: "One more" }), FULL);
    await expect(allStored()).resolves.toEqual(before);
    expect(model).toEqual([]);

    license.read.mockResolvedValue({ status: "valid" });
    await createdBy(await create({ ...DENTAL, name: "One more" }));
  });

  it.each(withoutLicense)("keeps a third one paused with the license %j", async (state) => {
    license.read.mockResolvedValue(state);
    answerModel({});
    await seedCampaign();

    const { campaign, suggested } = await createdBy(await create());

    expect({ campaign, suggested }).toMatchObject({
      campaign: { ...SUGGESTED, isPausedByLimit: true, state: "paused" },
      suggested: true,
    });
    expect(sentJobs).toEqual([]);
    await expect(activeCount()).resolves.toBe(2);
  });

  it("answers a name that was taken while the AI was asked, and does not ask again", async () => {
    const model = answerModel({}, undefined, {
      targets: async () => {
        await seedCampaign({ name: "DENTAL" });
        return acmeTargets;
      },
    });

    await expectError(await create(), NAME_TAKEN);
    expect(model).toHaveLength(2);
    await expect(listed()).resolves.toHaveLength(2);
  });

  it("creates one of two campaigns whose names differ only in case at the same moment", async () => {
    answerModel({});

    const answers = await Promise.all([create(), create({ ...DENTAL, name: "dENTAL" })]);

    expect(answers.map(({ status }) => status).toSorted()).toEqual([
      httpStatus.CREATED,
      httpStatus.CONFLICT,
    ]);
    const refused = answers.filter(({ status }) => status === httpStatus.CONFLICT);
    await Promise.all(refused.map(async (res) => expectError(res, NAME_TAKEN)));
    await expect(listed()).resolves.toHaveLength(2);
  });

  it("fails when the campaigns keep changing", async () => {
    answerModel({});
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(repositories.campaign, "createIfRoom").mockResolvedValue(null);

    await expectError(await create(), [
      httpStatus.INTERNAL_SERVER_ERROR,
      errors.INTERNAL_SERVER_ERROR,
    ]);
  });
});

describe("PUT /api/organizations/{organizationId}/campaigns/{campaignId}/status (integration)", () => {
  it("pauses every campaign, also the first, and keeps everything else of it", async () => {
    const second = await seedCampaign({ icp: "Dentists", keywords: ["missed calls"] });
    const [before] = await listed();

    await campaignOf(await setStatus(second, "paused"));
    await expect(campaignOf(await setStatus(organization.productId, "paused"))).resolves.toEqual({
      ...before,
      state: "paused",
    });

    await expect(listed()).resolves.toMatchObject([
      { state: "paused" },
      {
        idealCustomer: "Dentists",
        isPausedByLimit: false,
        keywords: ["missed calls"],
        state: "paused",
      },
    ]);
    expect(sentJobs).toEqual([]);
  });

  it("changes nothing for a status that the campaign already has", async () => {
    const paused = await seedCampaign({ status: "paused" });
    await seedCampaign();
    const before = await allStored();

    await expect(campaignOf(await setStatus(paused, "paused"))).resolves.toMatchObject({
      state: "paused",
    });
    await expect(
      campaignOf(await setStatus(organization.productId, "active")),
    ).resolves.toMatchObject({ state: "starting" });
    await expect(allStored()).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);
  });

  it.each(["", "ACTIVE", "starting"])("refuses the unknown status '%s'", async (status) => {
    await expectError(await setStatus(organization.productId, status), MALFORMED);
  });

  it("starts the search of a resumed campaign at once", async () => {
    const paused = await seedCampaign({ status: "paused" });

    await campaignOf(await setStatus(paused, "active"));

    expect(sentJobs).toMatchObject([{ type: "campaign.start", campaignId: paused }]);
    expect(sentJobs.map((job) => jobDelays.get(job))).toEqual([0]);
  });

  it.each(withoutLicense)("refuses a third active campaign with the license %j", async (state) => {
    license.read.mockResolvedValue(state);
    await seedCampaign();
    const third = await seedCampaign({ status: "paused" });
    const before = await allStored();

    await expectError(await setStatus(third, "active"), NO_ACTIVE_PLACE);
    await expect(allStored()).resolves.toEqual(before);
    expect(sentJobs).toEqual([]);

    await campaignOf(await setStatus(organization.productId, "paused"));
    await campaignOf(await setStatus(third, "active"));
    await expect(activeCount()).resolves.toBe(2);
  });

  it("has no limit with a valid license, whose end leaves the running ones as they are", async () => {
    license.read.mockResolvedValue({ status: "valid" });
    await seedCampaign();
    const others = [
      await seedCampaign({ status: "paused" }),
      await seedCampaign({ status: "paused" }),
    ];

    for (const campaignId of others) {
      await campaignOf(await setStatus(campaignId, "active"));
    }

    await expect(activeCount()).resolves.toBe(4);

    license.read.mockResolvedValue({ status: "expired", expiresOn: "2026-03-01" });
    await expect(listed()).resolves.toMatchObject([
      { state: "starting" },
      { state: "starting" },
      { state: "starting" },
      { state: "starting" },
    ]);
    await campaignOf(await setStatus(organization.productId, "paused"));
    await expectError(await setStatus(organization.productId, "active"), NO_ACTIVE_PLACE);
    await expect(activeCount()).resolves.toBe(3);
  });

  it("answers the active campaign when another request resumed it first", async () => {
    const paused = await seedCampaign({ status: "paused" });
    const resumeIfRoom = repositories.campaign.resumeIfRoom.bind(repositories.campaign);
    vi.spyOn(repositories.campaign, "resumeIfRoom").mockImplementationOnce(async (...input) => {
      await resumeIfRoom(...input);
      return resumeIfRoom(...input);
    });

    await expect(campaignOf(await setStatus(paused, "active"))).resolves.toMatchObject({
      state: "starting",
    });
  });
});

describe("the limit of active campaigns with several requests at once (integration)", () => {
  function statusesOf(answers: readonly Response[]): number[] {
    return answers.map(({ status }) => status).toSorted();
  }

  it("lets one of two creates have the last place", async () => {
    answerModel({});

    const created = await Promise.all(
      (await Promise.all([create(), create({ ...DENTAL, name: "Vets" })])).map(createdBy),
    );

    expect(created.map(({ campaign: { state } }) => state).toSorted()).toEqual([
      "paused",
      "starting",
    ]);
    await expect(activeCount()).resolves.toBe(2);
  });

  it("lets one of two resumes have the last place", async () => {
    const paused = [
      await seedCampaign({ status: "paused" }),
      await seedCampaign({ status: "paused" }),
    ];

    const answers = await Promise.all(paused.map(async (id) => setStatus(id, "active")));

    expect(statusesOf(answers)).toEqual([httpStatus.OK, httpStatus.CONFLICT]);
    await expect(activeCount()).resolves.toBe(2);
  });

  it("lets a create or a resume have the last place, not both", async () => {
    answerModel({});
    const paused = await seedCampaign({ status: "paused" });

    const [created, resumed] = await Promise.all([create(), setStatus(paused, "active")]);

    const { campaign } = await createdBy(created);
    expect([campaign.state, resumed.status]).toEqual(
      campaign.state === "paused" ? ["paused", httpStatus.OK] : ["starting", httpStatus.CONFLICT],
    );
    await expect(activeCount()).resolves.toBe(2);
  });

  it(
    "is never exceeded, whatever is created, paused and resumed in whichever order",
    async () => {
      answerModel({});
      let nameCount = 0;
      const place = fc.nat({ max: 5 });
      const step = fc.oneof(
        fc.constant({ type: "create" } as const),
        fc.record({ place, type: fc.constantFrom("pause", "resume") }),
      );
      const rounds = fc.array(fc.array(step, { minLength: 1, maxLength: 4 }), {
        minLength: 1,
        maxLength: 5,
      });

      await fc.assert(
        fc.asyncProperty(rounds, async (all) => {
          const { organizationId, owner, productId } = await seedOrganization();
          const request = { ipAddress: `2001:db8:${randomUUID().slice(0, 4)}::1`, user: owner };
          const ids = async () =>
            (await repositories.campaign.listByProductId(productId)).map(({ id }) => id);

          for (const round of all) {
            const known = await ids();

            await Promise.allSettled(
              round.map(async (next) => {
                if (next.type === "create") {
                  nameCount += 1;
                  const body = { ...DENTAL, name: `Campaign ${String(nameCount)}` };
                  return campaignService.create(organizationId, body, request);
                }

                const id = known[next.place % known.length] ?? productId;
                return campaignService[next.type](organizationId, id);
              }),
            );

            const active = await prisma.campaign.count({
              where: { productId, status: CampaignStatus.active },
            });
            expect(active).toBeLessThanOrEqual(limits.MAX_ACTIVE_CAMPAIGNS);
            await expect(ids()).resolves.toHaveLength(
              known.length + round.filter(({ type }) => type === "create").length,
            );
          }
        }),
        { numRuns: 15 },
      );
    },
    time.ONE_MINUTE,
  );
});
