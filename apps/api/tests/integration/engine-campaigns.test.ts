import type { BuyingEvent, Campaign, CampaignProduct, Prisma } from "@huglead/db";
import { httpStatus, limits, time } from "@huglead/shared/constants";
import type { UpdateCampaignBody, UpdateProductBody } from "@huglead/shared/validators";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import {
  addCampaign,
  changeProduct,
  createProduct,
  type ProductData,
  storedProduct,
} from "../helpers/campaign-product.js";
import { liveSubscriptionsOf, wantedAndLive } from "../helpers/campaign-searches.js";
import { env, failNextSend, resetRateLimitFakes, sentJobs } from "../helpers/cloudflare-workers.js";
import { seedLeads } from "../helpers/engine-leads.js";
import { acmeProfile, answerBrands } from "../helpers/engine-profile.js";
import { EngineQueue } from "../helpers/engine-queue.js";
import { newSignal, resetEngine, storedQuery } from "../helpers/engine-source.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { PaidCalls } from "../helpers/paid-calls.js";
import { setCreator } from "../helpers/preview.js";
import { sessionClient } from "../helpers/session-client.js";
import { toolCaller } from "../helpers/tool-caller.js";

const { mockGetSession } = vi.hoisted(() => {
  process.env.BASE_URL = "http://localhost:27440";
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
  process.env.SOCIALDATA_API_KEY = "socialdata-test-key";
  process.env.TREG_TOKEN = "treg-test-token";

  return { mockGetSession: vi.fn<() => Promise<unknown>>() };
});

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { env: settings } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { cronExpressions, runCron } = await import("../../src/cron.js");
const { sendCampaignStart, sendOwedCampaignStarts } =
  await import("../../src/engine/campaign-starts.js");
const { dispatchDueQueries } = await import("../../src/engine/dispatcher.js");
const { planMissingEvents } = await import("../../src/engine/missing-events.js");
const { resumePaidWork } = await import("../../src/engine/preview/resume-paid-work.js");
const { storeSignals } = await import("../../src/engine/signals.js");
const { targetingOf } = await import("../../src/engine/targeting/targeting-change.js");
const { updateTrackingTool } = await import("../../src/engine/tools/update-tracking.tool.js");
const { replaceClaim } = await import("../../src/lib/claims.js");
const { campaignService } = await import("../../src/services/index.js");

const web = sessionClient(app, mockGetSession);

const QUIET_MS = time.TWO_MINUTES;
const EVENTS: BuyingEvent[] = ["job_change", "decision_maker", "job_opening"];

const rival = {
  name: "Rival",
  domain: "rival.example",
  linkedinUrl: "https://linkedin.com/company/rival",
  xHandle: "rival",
  logoUrl: null,
};
const twin = {
  name: "Twin",
  domain: "twin.example",
  linkedinUrl: "https://linkedin.com/company/twin",
  xHandle: null,
  logoUrl: null,
};
const PlanInputSchema = z.object({ targets: z.object({ titles: z.array(z.string()) }) });
const PeopleInputSchema = z.object({ job_title: z.array(z.string()).optional() });
const OWN_ACCOUNTS = { companyXHandle: "acme_hq", confirmed: ["companyXHandle"] };

let organization: OrganizationRoster;
let paid: PaidCalls;
let productId: string;
let queue: EngineQueue;

async function stored(campaignId: string = productId): Promise<CampaignProduct> {
  return storedProduct(productId, campaignId);
}

function forgetRuns(): void {
  queue.ran.length = 0;
  paid.calls.length = 0;
}

async function start(campaignId: string): Promise<void> {
  await sendCampaignStart({ campaignId, id: productId });
}

async function settle(ms: number = time.THIRTY_MINUTES): Promise<void> {
  await queue.runFor(ms);
}

async function seedCompany(data: Partial<ProductData> = {}): Promise<void> {
  productId = randomUUID();
  await createProduct({
    id: productId,
    organizationId: organization.organizationId,
    url: `https://${productId}.example`,
    name: "Acme",
    description: "Reminds late payers",
    offer: "Chases invoices",
    icp: "Small studios",
    voice: "Warm",
    competitors: [rival],
    painPoints: ["clients pay late"],
    exclusions: [],
    keywords: ["late invoices"],
    ownAccounts: OWN_ACCOUNTS,
    targetTitles: ["Studio owner"],
    trackedEvents: EVENTS,
    status: "ready",
    ...data,
  });
  await start(productId);
  await settle();
  forgetRuns();
}

async function addSecond(data: Partial<Prisma.CampaignUncheckedCreateInput> = {}): Promise<string> {
  const { campaignId } = await addCampaign(await stored(), {
    icp: "Bookkeepers of agencies",
    keywords: ["unpaid bills"],
    targetTitles: ["Bookkeeper"],
    trackedEvents: EVENTS,
    ...data,
  });

  return campaignId;
}

async function seedCampaigns(
  data: Partial<Prisma.CampaignUncheckedCreateInput> = {},
): Promise<string> {
  await seedCompany();
  const campaignId = await addSecond(data);
  await start(campaignId);
  await settle();
  forgetRuns();

  return campaignId;
}

async function pause(campaignId: string): Promise<Campaign> {
  return campaignService.pause(organization.organizationId, campaignId);
}

async function resume(campaignId: string): Promise<Campaign> {
  return campaignService.resume(organization.organizationId, campaignId);
}

async function patch(changes: UpdateProductBody, target = "product"): Promise<number> {
  resetRateLimitFakes();
  const path = `/organizations/${organization.organizationId}/${target}`;
  return (await web(organization.owner, "PATCH", path, changes)).status;
}

async function saveCampaign(campaignId: string, changes: UpdateCampaignBody): Promise<void> {
  await expect(patch(changes, `campaigns/${campaignId}`)).resolves.toBe(httpStatus.OK);
}

async function save(changes: UpdateProductBody): Promise<void> {
  await expect(patch(changes)).resolves.toBe(httpStatus.OK);
}

async function track(
  change: Partial<Record<"add_competitors" | "remove_competitors", string[]>>,
): Promise<void> {
  const { organizationId, owner } = organization;
  await updateTrackingTool.call(toolCaller(organizationId, { userId: owner.id }), change);
}

async function confirmAccounts(
  ownAccounts: Prisma.ProductUncheckedUpdateInput["ownAccounts"],
): Promise<void> {
  await prisma.product.update({ where: { id: productId }, data: { ownAccounts } });
  sentJobs.push({ type: "accounts.sync", productId });
  await settle();
}

function plannedTitles(): Set<string> {
  return new Set(
    paid
      .inputs("model:search_plan")
      .flatMap((input) => PlanInputSchema.parse(input).targets.titles),
  );
}

function planForTitles(): void {
  let plans = 0;

  paid.onSearchPlan = (input) => {
    const [title = ""] = PlanInputSchema.parse(input).targets.titles;
    plans += 1;
    const searches = [{ phrase: `${title} plan${String(plans)}`, kind: "asking" }];

    return { reddit: searches, x: searches, linkedin: searches, web: [] };
  };
}

async function plannedForTitles(campaignId: string): Promise<Set<string | undefined>> {
  return new Set(
    (await liveSubscriptionsOf(campaignId)).flatMap(({ origin, query: { spec } }) =>
      origin === "planned" && spec.type === "phrase" ? [spec.phrase.split(" ")[0]] : [],
    ),
  );
}

function onSecondPlannedSearch(run: () => Promise<void>): void {
  const subscribe = repositories.productQuery.subscribe.bind(repositories.productQuery);
  let planned = 0;

  vi.spyOn(repositories.productQuery, "subscribe").mockImplementation(async (...input) => {
    const subscribed = await subscribe(...input);

    if (input[0].origin === "planned") {
      planned += 1;

      if (planned === 2) {
        await run();
      }
    }

    return subscribed;
  });
}

async function expectSearchesToMatch(...campaignIds: string[]): Promise<void> {
  for (const campaignId of campaignIds) {
    const { live, wanted } = await wantedAndLive(await stored(campaignId));
    expect(live).toEqual(wanted);
  }
}

async function searchesOf(campaignId: string): Promise<string[]> {
  return (await liveSubscriptionsOf(campaignId)).map(({ queryId }) => queryId).toSorted();
}

async function redditSearchFor(campaignId: string, phrase: string) {
  const found = (await liveSubscriptionsOf(campaignId)).find(
    ({ query: { source, spec } }) =>
      source === "reddit" && spec.type === "phrase" && spec.phrase === phrase,
  );
  assert.ok(found !== undefined);

  return found.query;
}

async function gradesOf(campaignId: string) {
  const grades = await prisma.signalGrade.findMany({
    where: { campaignId },
    include: { signal: true },
  });

  return grades.map(({ filterReason, gradedAt, signal }) => ({
    externalId: signal.externalId,
    filterReason,
    isGraded: gradedAt !== null,
  }));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  paid = new PaidCalls();
  answerBrands({ "twin.example": { linkedin: twin.linkedinUrl } });
  queue = new EngineQueue();
  await resetEngine();
  organization = await seedPaidOrganization();
});

afterEach(async () => {
  settings.WEBHOOK_SECRET = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("the start of a campaign (integration)", () => {
  it("searches two minutes after the last change, and pays only for what no campaign has", async () => {
    await seedCompany();
    const campaignId = await addSecond({ keywords: ["late invoices", "unpaid bills"] });
    await start(campaignId);

    await settle(QUIET_MS - time.TEN_SECONDS);
    await expect(searchesOf(campaignId)).resolves.toEqual([]);
    expect(paid.calls).toEqual([]);
    await settle();

    await expectSearchesToMatch(productId, campaignId);
    expect(new Set(paid.inputs("search:reddit"))).toEqual(new Set(["unpaid bills"]));
    expect(paid.inputs("search:linkedin")).toEqual(["unpaid bills", "unpaid bills"]);
    expect(paid.count("competitor:linkedin")).toBe(0);
    expect(paid.count("competitor:x")).toBe(0);
    expect(paid.inputs("model:search_plan")[0]).toMatchObject({
      profile: { competitors: [{ name: "Rival" }] },
      targets: { titles: ["Bookkeeper"] },
    });
    expect(queue.count("searches.extend")).toBeGreaterThan(0);
    expect(paid.inputs("people")).toContainEqual(
      expect.objectContaining({ job_title: ["bookkeeper"] }),
    );
    const read = (await liveSubscriptionsOf(campaignId)).find(
      ({ query }) => query.spec.type === "jobs",
    );
    expect(read?.query.spec).toMatchObject({ campaignId, productId });
  });

  it("starts at the latest ten minutes after it was created for someone who keeps editing", async () => {
    await seedCompany();
    const campaignId = await addSecond();
    await start(campaignId);

    for (let minute = 1; minute <= 9; minute += 1) {
      await saveCampaign(campaignId, { targetTitles: [`Title ${String(minute)}`] });
      await settle(time.ONE_MINUTE);
    }

    await expect(searchesOf(campaignId)).resolves.toEqual([]);
    expect(queue.count("targeting.settle")).toBe(0);
    await settle(time.TWO_MINUTES);

    await expectSearchesToMatch(productId, campaignId);
    expect(paid.count("model:search_plan")).toBe(1);
  });

  it("starts again with what is changed while the searches are planned", async () => {
    await seedCompany();
    const campaignId = await addSecond();
    paid.onModelCall = async () => saveCampaign(campaignId, { keywords: ["changed meanwhile"] });

    await start(campaignId);
    await settle();

    await expectSearchesToMatch(productId, campaignId);
  });

  describe("that is changed when some of its searches are added", () => {
    const edit = async (campaignId: string) =>
      saveCampaign(campaignId, { targetTitles: ["Accountant"] });

    async function startHalfway(halfway: (campaignId: string) => Promise<void>): Promise<string> {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      await seedCompany();
      const campaignId = await addSecond();
      planForTitles();
      onSecondPlannedSearch(async () => halfway(campaignId));
      await start(campaignId);
      await settle(QUIET_MS + time.TEN_SECONDS);
      await expect(plannedForTitles(campaignId)).resolves.toEqual(new Set(["bookkeeper"]));

      return campaignId;
    }

    async function expectOnlyNewSearches(campaignId: string): Promise<void> {
      await settle(QUIET_MS + time.ONE_MINUTE);

      await expect(plannedForTitles(campaignId)).resolves.toEqual(new Set(["accountant"]));
      await expectSearchesToMatch(productId, campaignId);
      expect(paid.count("model:search_plan")).toBe(2);
    }

    it("plans again for a change that is saved meanwhile", async () => {
      await expectOnlyNewSearches(await startHalfway(edit));
    });

    it("plans again for a change that is saved after the attempt failed", async () => {
      const campaignId = await startHalfway(async () => {
        throw new Error("The database is down");
      });
      await edit(campaignId);

      await expectOnlyNewSearches(campaignId);
    });

    it("plans again for a change that is saved during a pause", async () => {
      const { organizationId } = organization;
      const campaignId = await startHalfway(async (id) => {
        await campaignService.pause(organizationId, id);
      });
      await edit(campaignId);
      await campaignService.resume(organizationId, campaignId);

      await expectOnlyNewSearches(campaignId);
    });

    it("applies the keywords that changed during a pause of more than a day", async () => {
      const campaignId = await startHalfway(async (id) => {
        await pause(id);
      });
      await expect(redditSearchFor(campaignId, "unpaid bills")).resolves.toBeDefined();
      await saveCampaign(campaignId, { keywords: ["unpaid bills", "overdue clients"] });
      await saveCampaign(campaignId, { keywords: ["overdue clients"] });
      await settle(time.ONE_DAY + time.ONE_HOUR);

      await resume(campaignId);
      await settle();

      await expectSearchesToMatch(productId, campaignId);
      expect(paid.count("model:search_plan")).toBe(1);
    });
  });

  it("grades posts of the last 30 days that a search it shares has found before", async () => {
    await seedCompany();
    const query = await redditSearchFor(productId, "late invoices");
    await storeSignals(query, [newSignal("stored-before")], new Date());
    await settle();
    const campaignId = await addSecond({ keywords: ["late invoices"] });

    await start(campaignId);
    await settle();

    const graded = [{ externalId: "stored-before", filterReason: null, isGraded: true }];
    await expect(gradesOf(productId)).resolves.toEqual(graded);
    await expect(gradesOf(campaignId)).resolves.toEqual(graded);
    expect(paid.count("model:signal_grades")).toBe(2);
  });
});

describe("searches that two campaigns share (integration)", () => {
  it("reads once, and grades a post for each campaign by its own settings", async () => {
    const campaignId = await seedCampaigns({
      exclusions: ["freelancer"],
      keywords: ["late invoices"],
    });
    const query = await redditSearchFor(productId, "late invoices");
    await expect(redditSearchFor(campaignId, "late invoices")).resolves.toMatchObject({
      id: query.id,
    });

    await settle(3 * time.ONE_HOUR);
    await dispatchDueQueries();
    await settle(time.ONE_MINUTE);
    expect(
      paid.inputs("search:reddit").filter((asked) => String(asked).includes("late invoices")),
    ).toHaveLength(1);

    const post = newSignal("found-once", { authorHeadline: "Freelancer in Porto" });
    await storeSignals(query, [post], new Date());
    expect(
      new Set(sentJobs.flatMap((job) => (job.type === "signals.grade" ? [job.campaignId] : []))),
    ).toEqual(new Set([productId, campaignId]));
    await settle();

    const graded = { externalId: "found-once", isGraded: true };
    await expect(gradesOf(productId)).resolves.toEqual([{ ...graded, filterReason: null }]);
    await expect(gradesOf(campaignId)).resolves.toEqual([
      { ...graded, filterReason: "excluded_word" },
    ]);
  });
});

describe("changes to the company of two campaigns (integration)", () => {
  it("starts and ends the searches for a competitor in every active campaign", async () => {
    const campaignId = await seedCampaigns();

    await save({ competitors: [rival, twin] });
    await settle();
    await expectSearchesToMatch(productId, campaignId);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);

    await save({ competitors: [] });
    await settle();
    await expectSearchesToMatch(productId, campaignId);
  });

  it("does the same for a competitor the assistant adds and removes", async () => {
    const campaignId = await seedCampaigns();

    await track({ add_competitors: ["twin.example"] });
    await settle();
    await expectSearchesToMatch(productId, campaignId);
    await expect(stored(campaignId)).resolves.toMatchObject({
      competitors: [{ name: "Rival" }, { name: "twin.example" }],
    });

    await track({ remove_competitors: ["rival.example", "twin.example"] });
    await settle();
    await expectSearchesToMatch(productId, campaignId);
  });

  it("starts an own account in every started campaign, and ends it in all, also in a paused one", async () => {
    await seedCompany({ ownAccounts: {} });
    const campaignId = await addSecond();
    await start(campaignId);
    await settle();
    const unstarted = await addSecond();
    forgetRuns();

    await confirmAccounts(OWN_ACCOUNTS);
    await expectSearchesToMatch(productId, campaignId);
    await expect(searchesOf(unstarted)).resolves.toEqual([]);
    expect(paid.count("competitor:x")).toBe(1);

    await campaignService.pause(organization.organizationId, campaignId);
    await confirmAccounts({});
    await expectSearchesToMatch(productId, campaignId);
  });

  it.each<[string, UpdateProductBody, number]>([
    ["the offer", { offer: "Collects unpaid money" }, 0],
    ["the description, with one new offer for all", { description: "Collects money" }, 1],
  ])("plans every campaign again after a change of %s", async (_case, change, offersWritten) => {
    const campaignId = await seedCampaigns();
    await settle(time.ONE_DAY);
    forgetRuns();

    await save(change);
    await settle(2 * time.ONE_HOUR);

    expect(plannedTitles()).toEqual(new Set(["Bookkeeper", "Studio owner"]));
    expect(paid.count("model:product_profile")).toBe(offersWritten);
    await expect(stored()).resolves.toMatchObject({ icp: "Small studios" });
    await expect(stored(campaignId)).resolves.toMatchObject({
      icp: "Bookkeepers of agencies",
      ...change,
      ...(offersWritten === 0 ? {} : { offer: acmeProfile.offer }),
    });
  });

  it.each<[string, UpdateCampaignBody]>([
    ["ideal customer", { idealCustomer: "Bookkeepers of studios" }],
    ["pain points", { painPoints: ["nobody answers the phone"] }],
  ])("plans only one of them again after a change of its %s", async (_case, change) => {
    const campaignId = await seedCampaigns();
    await settle(time.ONE_DAY);
    const first = await stored();
    forgetRuns();

    await saveCampaign(campaignId, change);
    await settle(2 * time.ONE_HOUR);

    expect(plannedTitles()).toEqual(new Set(["Bookkeeper"]));
    await expect(stored()).resolves.toEqual(first);
  });

  it.each<["searches.replan" | "targeting.settle", UpdateProductBody]>([
    ["searches.replan", { description: "Collects money" }],
    ["targeting.settle", { competitors: [rival, twin] }],
  ])("sends %s for all other campaigns at the same time", async (type, change) => {
    const campaignId = await seedCampaigns();
    const third = await addSecond({ name: "Third" });
    await start(third);
    await settle(time.ONE_DAY);
    const send = env.JOBS.send.bind(env.JOBS);
    const others = Promise.withResolvers<undefined>();
    const waiting = new Set<string>();
    vi.spyOn(env.JOBS, "send").mockImplementation(async (job, options) => {
      if (job.type === type && job.campaignId !== productId) {
        waiting.add(job.campaignId);

        if (waiting.size === 2) {
          others.resolve(undefined);
        }

        await others.promise;
      }

      return send(job, options);
    });

    await save(change);

    expect(waiting).toEqual(new Set([campaignId, third]));
  });

  it("changes nothing in any campaign when a change cannot be sent, and does it all later", async () => {
    const campaignId = await seedCampaigns();
    await settle(time.ONE_DAY);
    forgetRuns();
    const refusal = new Error("Queue is down");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const send = env.JOBS.send.bind(env.JOBS);
    const refused = vi.spyOn(env.JOBS, "send").mockImplementation(async (job, options) => {
      if (job.type === "searches.replan" && job.campaignId === campaignId) {
        throw refusal;
      }

      return send(job, options);
    });

    await expect(patch({ description: "Collects money" })).resolves.toBe(
      httpStatus.INTERNAL_SERVER_ERROR,
    );
    refused.mockRestore();
    await expect(stored()).resolves.toMatchObject({ description: "Reminds late payers" });
    await settle(2 * time.ONE_HOUR);
    expect(paid.calls).toEqual([]);

    await save({ description: "Collects money" });
    await settle(2 * time.ONE_HOUR);
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper", "Studio owner"]));
  });
});

describe("changes to one of two campaigns (integration)", () => {
  it("changes only its own searches, whichever of the two it is", async () => {
    const campaignId = await seedCampaigns();
    const first = await searchesOf(productId);

    await saveCampaign(campaignId, {
      keywords: ["overdue bills"],
      targetTitles: ["Accountant"],
      trackedEvents: ["job_change"],
    });
    await settle();
    await expectSearchesToMatch(campaignId);
    await expect(searchesOf(productId)).resolves.toEqual(first);

    const second = await searchesOf(campaignId);
    await save({ keywords: ["money is late"], targetTitles: ["Owner"], trackedEvents: [] });
    await settle();
    await expectSearchesToMatch(productId);
    await expect(searchesOf(campaignId)).resolves.toEqual(second);
    expect(queue.count("targeting.apply")).toBe(2);
  });

  it.each([
    ["the first one switches off and on next to an active one", true],
    ["the other one switches off and on next to a paused one", false],
  ])("brings back for free what %s", async (_case, isFirst) => {
    settings.WEBHOOK_SECRET = "webhook-test-secret";
    const trackedEvents: BuyingEvent[] = [...EVENTS, "funding"];
    await seedCompany({ trackedEvents });
    const campaignId = await addSecond({ trackedEvents });
    await start(campaignId);
    await settle();
    const [changed, untouched] = isFirst ? [productId, campaignId] : [campaignId, productId];
    const searches = await searchesOf(changed);
    const storedOfUntouched = async () =>
      prisma.productQuery.findMany({ where: { campaignId: untouched }, orderBy: { id: "asc" } });
    const before = await storedOfUntouched();
    const readFundingNews = { source: "web", lastRunAt: { not: null } } as const;
    await expect(prisma.signalQuery.count({ where: readFundingNews })).resolves.toBe(1);
    forgetRuns();

    if (!isFirst) {
      await pause(untouched);
    }

    for (const events of [[], trackedEvents]) {
      await saveCampaign(changed, { trackedEvents: events });
      await settle(time.FIVE_MINUTES);
      await dispatchDueQueries();
      await settle(time.TEN_SECONDS);
      await expectSearchesToMatch(changed);
      await expect(storedOfUntouched()).resolves.toEqual(before);
    }

    await expect(searchesOf(changed)).resolves.toEqual(searches);
    const paidForSignals = ["jobs", "model:event_plan", "people", "search:web"];
    expect(paid.kinds().filter((kind) => paidForSignals.includes(kind))).toEqual([]);
  });

  it("makes up for a plan that failed only in the campaign it failed for", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const campaignId = await seedCampaigns();
    const trackedEvents: BuyingEvent[] = [...EVENTS, "funding"];
    const failModelCall = async (): Promise<void> => {
      paid.onModelCall = failModelCall;
      throw new Error("The model is down");
    };
    paid.foundNews.length = 0;
    await save({ trackedEvents });
    await settle();
    paid.onModelCall = failModelCall;
    await saveCampaign(campaignId, { trackedEvents });
    await settle();
    paid.onModelCall = null;
    forgetRuns();

    for (const changed of [productId, campaignId]) {
      for (const events of [["funding" as const], trackedEvents]) {
        await saveCampaign(changed, { trackedEvents: events });
        await settle(time.FIVE_MINUTES);
      }
    }

    expect(paid.inputs("model:event_plan")).toMatchObject([
      { targets: { titles: ["Bookkeeper"] } },
    ]);
    await expectSearchesToMatch(productId, campaignId);
  });

  it("holds back only its own reads while it is edited", async () => {
    const campaignId = await seedCampaigns();
    await settle(time.ONE_WEEK);
    forgetRuns();

    await saveCampaign(campaignId, { targetTitles: ["Accountant"] });
    await dispatchDueQueries();
    await settle(time.ONE_MINUTE);

    const titles = paid
      .inputs("people")
      .flatMap((input) => PeopleInputSchema.parse(input).job_title ?? []);
    expect(titles).toEqual(["studio owner"]);
  });

  it("applies a change whose work was stored before a message named its campaign", async () => {
    const campaignId = await seedCampaigns();
    const second = await searchesOf(campaignId);
    const { competitors, keywords, targetTitles, trackedEvents } = await stored();
    const changedAt = new Date().toISOString();
    const work = {
      type: "targeting.apply",
      productId,
      changedAt,
      addedCompetitors: [],
      addedKeywords: [],
      haveTargetsChanged: false,
      removedCompetitors: [],
      removedKeywords: ["late invoices"],
    };
    const targeting = {
      ...targetingOf(await stored()),
      competitors,
      keywords: [],
      targetTitles,
      trackedEvents,
    };
    await replaceClaim(
      `engine:targeting-applied:${productId}`,
      time.ONE_DAY,
      JSON.stringify({ id: changedAt, targeting, work: [work] }),
    );

    await save({ keywords: [...keywords, "overdue invoices"] });
    await settle();

    await expectSearchesToMatch(productId);
    await expect(searchesOf(campaignId)).resolves.toEqual(second);
  });
});

describe("a campaign whose start was lost (integration)", () => {
  async function ownStarts(): Promise<number> {
    queue.ran.length = 0;
    await sendOwedCampaignStarts();
    const starts = queue.jobs().filter(({ type }) => type === "campaign.start");
    queue.lose("campaign.start");

    return starts.length;
  }

  it("is started again after 15 minutes, then hourly, three times a day at most, and never once it searches", async () => {
    await seedCompany();
    const campaignId = await addSecond();
    await addSecond({ status: "paused" });

    await settle(time.FIFTEEN_MINUTES - time.ONE_MINUTE);
    await expect(ownStarts()).resolves.toBe(0);
    await settle(time.TWO_MINUTES);
    const sent: number[] = [];

    for (let halfHour = 0; halfHour < 8; halfHour += 1) {
      sent.push(await ownStarts());
      await settle(time.THIRTY_MINUTES);
    }

    expect(sent).toEqual([1, 0, 1, 0, 1, 0, 0, 0]);

    await settle(time.ONE_DAY);
    await sendOwedCampaignStarts();
    await settle();
    await expectSearchesToMatch(productId, campaignId);
    await settle(time.ONE_DAY);
    await expect(ownStarts()).resolves.toBe(0);
  });

  it("is tried again when the plan fails, and starts once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedCompany();
    const campaignId = await addSecond();
    paid.onModelCall = async () => {
      throw new Error("The model is down");
    };

    await start(campaignId);
    await settle();

    await expectSearchesToMatch(productId, campaignId);
    expect(queue.count("campaign.start")).toBeGreaterThan(2);
  });

  it("is started again when every attempt failed after adding a search", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedCompany();
    const campaignId = await addSecond();
    const subscribe = repositories.productQuery.subscribe.bind(repositories.productQuery);
    const down = vi
      .spyOn(repositories.productQuery, "subscribe")
      .mockImplementation(async (...input) => {
        await subscribe(...input);
        throw new Error("The database is down");
      });
    await start(campaignId);
    await settle();
    down.mockRestore();
    const origins = (await liveSubscriptionsOf(campaignId)).map(({ origin }) => origin);
    expect(new Set(origins)).toEqual(new Set(["competitor", "keyword", "planned"]));

    await sendOwedCampaignStarts();
    await settle();

    await expectSearchesToMatch(productId, campaignId);
  });

  it("starts nothing for a campaign that is gone or whose company is built", async () => {
    await seedCompany();
    const [gone, waiting] = [await addSecond(), await addSecond({ name: "Third" })];
    await start(gone);
    await prisma.campaign.delete({ where: { id: gone } });
    await settle();
    await prisma.product.update({ where: { id: productId }, data: { status: "building" } });
    await start(waiting);
    await settle();

    expect(paid.calls).toEqual([]);
    await expect(searchesOf(waiting)).resolves.toEqual([]);
  });
});

describe("a paused campaign (integration)", () => {
  async function dispatchFor(ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += time.FIVE_MINUTES) {
      await settle(time.FIVE_MINUTES);
      await dispatchDueQueries();
    }

    await settle(time.TEN_SECONDS);
  }

  it("costs nothing, whatever was waiting, and what only it searched for stops", async () => {
    const campaignId = await seedCampaigns();
    const own = await redditSearchFor(campaignId, "unpaid bills");
    const shared = await redditSearchFor(campaignId, "clients never pay on time");
    await saveCampaign(campaignId, {
      idealCustomer: "Accountants",
      keywords: ["unpaid bills", "new one"],
    });
    await storeSignals(own, [newSignal("waiting")], new Date());

    await pause(campaignId);
    await settle(2 * time.ONE_HOUR);

    expect(paid.calls).toEqual([]);
    await expect(prisma.signalGrade.findMany({ where: { campaignId } })).resolves.toMatchObject([
      { gradedAt: null, queuedAt: null },
    ]);
    await settle(time.ONE_WEEK);
    await dispatchDueQueries();
    await expect(storedQuery(own)).resolves.toMatchObject({ status: "stopped" });
    await expect(storedQuery(shared)).resolves.toMatchObject({ status: "active" });

    await resume(campaignId);
    await settle(2 * time.ONE_HOUR);
    await expectSearchesToMatch(productId, campaignId);
    await expect(gradesOf(campaignId)).resolves.toEqual([
      { externalId: "waiting", filterReason: null, isGraded: true },
    ]);
    await expect(redditSearchFor(campaignId, "new one")).resolves.toMatchObject({
      status: "active",
    });
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper"]));
  });

  it("leaves its posts alone at a poll of a search it shares, and grades them once it is resumed", async () => {
    const campaignId = await seedCampaigns();
    const shared = await redditSearchFor(campaignId, "clients never pay on time");
    await storeSignals(shared, [newSignal("before")], new Date());
    await pause(campaignId);
    await settle(time.ONE_MINUTE);

    await storeSignals(shared, [newSignal("meanwhile")], new Date());
    expect(sentJobs).toMatchObject([{ campaignId: productId, type: "signals.grade" }]);
    await settle(time.ONE_MINUTE);
    await resume(campaignId);
    await settle();

    const graded = (await gradesOf(campaignId)).filter(({ isGraded }) => isGraded);
    expect(new Set(graded.map(({ externalId }) => externalId))).toEqual(
      new Set(["before", "meanwhile"]),
    );
  });

  it("pays for nothing when it is resumed unchanged, three times in a row, until a read is due", async () => {
    await seedCompany({ trackedEvents: [...EVENTS, "hiring_surge", "funding"] });
    const weekly = (await liveSubscriptionsOf(productId)).flatMap(({ query }) =>
      query.spec.type === "people" || query.spec.type === "jobs" ? [query] : [],
    );
    const isOverAt = weekly.map(({ lastRunAt }) => Number(lastRunAt) + time.ONE_WEEK);
    const runs = async () =>
      Promise.all(weekly.map(async (query) => (await storedQuery(query)).runCount));

    for (let pauses = 0; pauses < 3; pauses += 1) {
      await pause(productId);
      await dispatchFor(time.FIFTEEN_MINUTES);
      await expect(prisma.signalQuery.count({ where: { status: "active" } })).resolves.toBe(0);
      await resume(productId);
      await dispatchFor(time.FIFTEEN_MINUTES);
      await expect(prisma.signalQuery.count({ where: { status: "stopped" } })).resolves.toBe(0);
    }

    expect(queue.count("query.poll")).toBe(0);
    expect(paid.calls).toEqual([]);
    vi.setSystemTime(Math.min(...isOverAt) - time.FIVE_MINUTES - time.TEN_SECONDS);
    await dispatchFor(time.FIVE_MINUTES);
    await expect(runs()).resolves.toEqual([1, 1, 1]);
    await dispatchFor(time.FIFTEEN_MINUTES);
    await expect(runs()).resolves.toEqual([2, 2, 2]);
  });

  it("plans once for targets that change during the pause, and reads only the new searches, once", async () => {
    await seedCompany({ trackedEvents: ["job_change"] });
    const before = await searchesOf(productId);
    planForTitles();
    await pause(productId);
    await dispatchFor(time.FIFTEEN_MINUTES);
    await saveCampaign(productId, { targetTitles: ["Accountant"] });
    await dispatchFor(time.FIFTEEN_MINUTES);
    expect(paid.calls).toEqual([]);

    await resume(productId);
    await dispatchFor(time.ONE_HOUR);

    const added = (await liveSubscriptionsOf(productId)).filter(
      ({ queryId }) => !before.includes(queryId),
    );
    expect(added.map(({ query }) => query.spec.type).toSorted()).toEqual([
      "people",
      "phrase",
      "phrase",
      "phrase",
    ]);
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.count("model:search_plan")).toBe(1);
    expect(added.map(({ query }) => query.runCount)).toEqual(added.map(() => 1));
    expect(queue.count("query.poll")).toBe(added.length);
    forgetRuns();
    await dispatchFor(time.THIRTY_MINUTES);
    expect(paid.calls).toEqual([]);
  });

  it("pays for nothing in more than a week, and then reads once what came due", async () => {
    await seedCompany({ trackedEvents: ["job_change"] });
    const searches = await searchesOf(productId);
    await pause(productId);

    for (let days = 0; days < 9; days += 1) {
      await settle(time.ONE_DAY);
      await dispatchDueQueries();
      await planMissingEvents();
    }

    await settle();
    expect(paid.calls).toEqual([]);
    await resume(productId);

    for (const ms of [time.THIRTY_MINUTES, time.ONE_HOUR]) {
      await dispatchFor(ms);
      expect(paid.count("people")).toBe(1);
      expect(queue.count("query.poll")).toBe(searches.length);
    }
  });

  it("changes no read of the other campaign, also not of a search that both share", async () => {
    const campaignId = await seedCampaigns();
    const shared = await redditSearchFor(campaignId, "clients never pay on time");
    const others = async () =>
      (await liveSubscriptionsOf(productId)).map(({ query, queryId }) => ({
        isActive: query.status === "active",
        nextRunAt: query.nextRunAt,
        queryId,
      }));
    const before = await others();
    expect(before.map(({ queryId }) => queryId)).toContain(shared.id);

    await pause(campaignId);
    await dispatchFor(time.FIFTEEN_MINUTES);
    await expect(others()).resolves.toEqual(before);
    expect(paid.calls).toEqual([]);

    vi.setSystemTime(shared.nextRunAt.getTime() - time.FIVE_MINUTES);
    await dispatchFor(time.FIVE_MINUTES);
    await resume(campaignId);
    await dispatchFor(time.THIRTY_MINUTES);
    await expect(storedQuery(shared)).resolves.toMatchObject({ runCount: shared.runCount + 1 });
  });

  it("starts no job for an edit, and searches for all of them once it is resumed", async () => {
    const campaignId = await seedCampaigns();
    await settle(time.ONE_DAY);
    await pause(campaignId);
    forgetRuns();

    await saveCampaign(campaignId, { keywords: ["first edit"], targetTitles: ["Accountant"] });
    await saveCampaign(campaignId, { idealCustomer: "Accountants", keywords: ["second edit"] });
    await settle();
    expect(queue.ran).toEqual([]);
    await save({ competitors: [twin], description: "Collects money" });
    await settle(2 * time.ONE_HOUR);
    await expectSearchesToMatch(productId);
    expect(plannedTitles()).toEqual(new Set(["Studio owner"]));
    forgetRuns();

    await resume(campaignId);
    await settle(2 * time.ONE_HOUR);

    await expectSearchesToMatch(productId, campaignId);
    expect(plannedTitles()).toEqual(new Set(["Accountant"]));
    expect(paid.count("competitor:linkedin")).toBe(0);
  });

  it("plans, on a resume, for a signal chosen before the pause although only another one changes in it", async () => {
    const campaignId = await seedCampaigns({ trackedEvents: ["job_change"] });
    await saveCampaign(campaignId, { trackedEvents: ["job_change", "decision_maker"] });
    await pause(campaignId);
    await settle();
    await saveCampaign(campaignId, { trackedEvents: ["decision_maker"] });
    await settle();
    expect(paid.count("model:event_plan")).toBe(0);

    await resume(campaignId);
    await settle();

    expect(paid.count("model:event_plan")).toBe(1);
    await expectSearchesToMatch(campaignId);
  });

  it("starts on a resume when it was paused before it ever searched", async () => {
    await seedCompany();
    const campaignId = await addSecond();
    await start(campaignId);
    await pause(campaignId);
    await settle();
    await expect(searchesOf(campaignId)).resolves.toEqual([]);

    await resume(campaignId);
    await settle();

    await expectSearchesToMatch(productId, campaignId);
  });

  it("can be the first one, while the other goes on", async () => {
    const campaignId = await seedCampaigns();
    await pause(productId);

    await save({ competitors: [twin] });
    await settle();
    await expectSearchesToMatch(campaignId);
    expect(new Set(paid.kinds())).toEqual(new Set(["competitor:linkedin", "employees:search"]));

    await resume(productId);
    await settle();
    await expectSearchesToMatch(productId, campaignId);
  });

  it("stays paused when the job of the resume cannot be sent", async () => {
    const campaignId = await seedCampaigns();
    await pause(campaignId);
    failNextSend(new Error("Queue is down"));

    await expect(resume(campaignId)).rejects.toThrow("Queue is down");

    await expect(stored(campaignId)).resolves.toMatchObject({ status: "paused" });
  });

  it("does nothing the second time, and nothing to a campaign of another organization", async () => {
    const campaignId = await seedCampaigns();

    await expect(resume(campaignId)).resolves.toMatchObject({ status: "active" });
    expect(sentJobs).toEqual([]);
    await pause(campaignId);
    await expect(pause(campaignId)).resolves.toMatchObject({ status: "paused" });

    const other = await seedPaidOrganization();
    const notFound = { status: httpStatus.NOT_FOUND };
    await expect(campaignService.resume(other.organizationId, campaignId)).rejects.toMatchObject(
      notFound,
    );
    await expect(pause(randomUUID())).rejects.toMatchObject(notFound);
    await expect(stored(campaignId)).resolves.toMatchObject({ status: "paused" });
  });

  it("is paused also when it is edited at that moment, but gives up on one that keeps changing", async () => {
    const campaignId = await seedCampaigns();
    const update = repositories.campaign.updateIfUnchanged.bind(repositories.campaign);
    vi.spyOn(repositories.campaign, "updateIfUnchanged").mockImplementationOnce(
      async (...input) => {
        await prisma.campaign.update({ where: { id: campaignId }, data: { icp: "Meanwhile" } });
        return update(...input);
      },
    );

    await expect(pause(campaignId)).resolves.toMatchObject({ icp: "Meanwhile", status: "paused" });

    await resume(campaignId);
    vi.spyOn(repositories.campaign, "updateIfUnchanged").mockResolvedValue(null);
    await expect(pause(campaignId)).rejects.toThrow("kept changing");
  });
});

describe("campaigns that get access again (integration)", { timeout: time.ONE_MINUTE }, () => {
  it("goes on with every active campaign and leaves a paused one paused", async () => {
    const campaignId = await seedCampaigns();
    const paused = await addSecond({ name: "Third" });
    await start(paused);
    await settle();
    await campaignService.pause(organization.organizationId, paused);
    const before = await searchesOf(paused);
    await endPlan(organization);
    await save({ competitors: [twin] });
    await saveCampaign(campaignId, { keywords: ["changed without a plan"] });
    await settle(time.ONE_WEEK);
    await dispatchDueQueries();
    forgetRuns();
    await settle();
    expect(paid.calls).toEqual([]);

    await prisma.organizationSubscription.update({
      where: { organizationId: organization.organizationId },
      data: { status: "active" },
    });
    await resumePaidWork(organization.organizationId);
    expect(
      queue.jobs().flatMap((job) => (job.type === "campaign.start" ? [job.campaignId] : [])),
    ).toEqual([campaignId]);
    await settle();

    await expectSearchesToMatch(productId, campaignId);
    await expect(stored(paused)).resolves.toMatchObject({ status: "paused" });
    expect(before).not.toEqual([]);
    await expect(searchesOf(paused)).resolves.toEqual(before);
  });

  it("leaves a paused first campaign alone and starts the others", async () => {
    const campaignId = await seedCampaigns();
    await campaignService.pause(organization.organizationId, productId);

    await resumePaidWork(organization.organizationId);

    expect(queue.jobs()).toMatchObject([{ type: "campaign.start", campaignId }]);
  });
});

describe("campaigns of an account in the beta (integration)", { timeout: time.ONE_MINUTE }, () => {
  async function seedThird(): Promise<string> {
    const campaignId = await addSecond({ keywords: ["money owed"], targetTitles: ["Accountant"] });
    await start(campaignId);
    await settle();

    return campaignId;
  }

  async function runCrons(): Promise<void> {
    await runCron(cronExpressions.everyFiveMinutes);
    await runCron(cronExpressions.everyMorning);
    await settle(2 * time.ONE_HOUR);
  }

  async function useUpLeads(): Promise<void> {
    const { organizationId } = organization;
    const accountLimit = limits.MAX_BETA_LEADS_PER_ACCOUNT;
    await seedLeads(await stored(), accountLimit, "won");
    const oneMore = await repositories.lead.upsertForPerson({
      accountLimit,
      campaignId: productId,
      organizationId,
      personKey: randomUUID(),
      productId,
      topScore: 80,
      topSignalId: null,
    });

    expect(oneMore).toBeNull();
  }

  async function makeRoomForLeads(): Promise<void> {
    const { organizationId } = organization;
    await prisma.lead.deleteMany({ where: { organizationId } });
    await runCron(cronExpressions.everyFiveMinutes);
    await settle(2 * time.ONE_HOUR);
  }

  beforeEach(async () => {
    const { organizationId, owner } = organization;
    await prisma.organizationSubscription.delete({ where: { organizationId } });
    await setCreator(organizationId, owner.id);
    await repositories.organization.startBeta(organizationId, new Date());
  });

  it("search, plan and grade below the limit, except a paused one", async () => {
    const campaignId = await seedCampaigns();
    const paused = await seedThird();
    const before = await searchesOf(paused);
    const [ownOfPaused, ownOfSecond] = [
      await redditSearchFor(paused, "money owed"),
      await redditSearchFor(campaignId, "unpaid bills"),
    ];
    await pause(paused);
    await settle(time.ONE_DAY);
    forgetRuns();

    await save({ description: "Collects money" });
    await saveCampaign(campaignId, { keywords: ["unpaid bills", "new words"] });
    await saveCampaign(paused, { keywords: ["money owed", "quiet words"] });
    await storeSignals(ownOfSecond, [newSignal("found")], new Date());
    await storeSignals(ownOfPaused, [newSignal("ignored")], new Date());
    await settle(time.ONE_WEEK);
    await runCrons();

    await expectSearchesToMatch(productId, campaignId);
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper", "Studio owner"]));
    await expect(gradesOf(campaignId)).resolves.toEqual([
      { externalId: "found", filterReason: null, isGraded: true },
    ]);
    await expect(searchesOf(paused)).resolves.toEqual(before);
    await expect(gradesOf(paused)).resolves.toEqual([]);
    await expect(storedQuery(ownOfPaused)).resolves.toMatchObject({ status: "stopped" });
    expect(paid.inputs("search:reddit")).toContain("new words");
    expect(paid.inputs("search:reddit")).not.toContain("money owed");
    expect(paid.inputs("search:reddit")).not.toContain("quiet words");
  });

  it("search and plan nothing at the lead limit, and all but a paused one go on once it lifts", async () => {
    const campaignId = await seedCampaigns();
    const paused = await seedThird();
    const before = await searchesOf(paused);
    await pause(paused);
    const unstarted = await addSecond({ targetTitles: ["Controller"] });
    const own = await redditSearchFor(campaignId, "unpaid bills");
    await useUpLeads();
    forgetRuns();

    await start(unstarted);
    await save({ competitors: [twin], description: "Collects money" });
    await saveCampaign(campaignId, { keywords: ["unpaid bills", "changed at the limit"] });
    await storeSignals(own, [newSignal("waiting")], new Date());
    await settle(time.ONE_WEEK);
    await runCrons();

    expect(paid.calls).toEqual([]);
    await expect(searchesOf(unstarted)).resolves.toEqual([]);
    await expect(storedQuery(own)).resolves.toMatchObject({ status: "stopped" });

    await makeRoomForLeads();

    await expectSearchesToMatch(productId, campaignId, unstarted);
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper", "Controller", "Studio owner"]));
    await expect(storedQuery(own)).resolves.toMatchObject({ status: "active" });
    await expect(gradesOf(campaignId)).resolves.toEqual([
      { externalId: "waiting", filterReason: null, isGraded: true },
    ]);
    await expect(stored(paused)).resolves.toMatchObject({ status: "paused" });
    await expect(searchesOf(paused)).resolves.toEqual(before);
  });

  it("follow the edits of a first campaign that was resumed at the lead limit, once it lifts", async () => {
    await seedCampaigns();
    await settle(time.ONE_DAY);
    await pause(productId);
    await saveCampaign(productId, { keywords: ["edited"], targetTitles: ["Agency owner"] });
    await useUpLeads();
    forgetRuns();

    await resume(productId);
    await settle();
    expect(paid.calls).toEqual([]);

    await makeRoomForLeads();

    await expectSearchesToMatch(productId);
    expect(plannedTitles()).toEqual(new Set(["Agency owner"]));
  });
});

describe("a build of a company with two campaigns (integration)", () => {
  async function build(data: Partial<ProductData>, prepare?: () => void): Promise<void> {
    await settle(time.ONE_DAY);
    forgetRuns();
    const { rows } = await changeProduct(productId, { ...data, status: "building" });
    prepare?.();
    sentJobs.push({
      type: "profile.build",
      productId,
      startedAt: rows.product.updatedAt.toISOString(),
    });
    await settle(2 * time.ONE_HOUR);
  }

  it("plans the other campaign again too, and leaves its ideal customer alone", async () => {
    const campaignId = await seedCampaigns();

    await build({ description: "Collects money", offer: "Collects unpaid money" });

    await expect(stored()).resolves.toMatchObject({ status: "ready" });
    expect(plannedTitles()).toContain("Bookkeeper");
    await expectSearchesToMatch(productId, campaignId);
    await expect(stored(campaignId)).resolves.toMatchObject({ icp: "Bookkeepers of agencies" });
  });

  it("only finishes for a paused first campaign, which is planned again when it is resumed", async () => {
    const campaignId = await seedCampaigns();
    await campaignService.pause(organization.organizationId, productId);

    await build({ offer: "Collects unpaid money" });

    await expect(stored()).resolves.toMatchObject({
      rows: { product: { onboardingStep: null, status: "ready" } },
      status: "paused",
    });
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper"]));
    await expectSearchesToMatch(campaignId);

    forgetRuns();
    await campaignService.resume(organization.organizationId, productId);
    await settle(2 * time.ONE_HOUR);
    expect(plannedTitles()).toEqual(new Set(["Studio owner"]));
  });

  it("finishes also when the first campaign is paused meanwhile", async () => {
    const campaignId = await seedCampaigns();
    const { organizationId } = organization;

    await build({ offer: "Collects unpaid money" }, () => {
      paid.onModelCall = async () => {
        await campaignService.pause(organizationId, productId);
      };
    });

    await expect(stored()).resolves.toMatchObject({
      rows: { product: { status: "ready" } },
      status: "paused",
    });
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper", "Studio owner"]));

    await campaignService.resume(organizationId, productId);
    await settle();
    await expectSearchesToMatch(productId, campaignId);
  });

  it("plans a paused first campaign again when it is resumed meanwhile", async () => {
    const campaignId = await seedCampaigns();
    const { organizationId } = organization;
    await campaignService.pause(organizationId, productId);
    const update = repositories.product.updateIfUnchanged.bind(repositories.product);

    await build({ offer: "Collects unpaid money" }, () => {
      vi.spyOn(repositories.product, "updateIfUnchanged").mockImplementationOnce(
        async (...input) => {
          await campaignService.resume(organizationId, productId);
          await queue.deliverNext();
          return update(...input);
        },
      );
    });

    await expect(stored()).resolves.toMatchObject({ status: "ready" });
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper", "Studio owner"]));
    await expectSearchesToMatch(productId, campaignId);
  });

  it("plans a paused other campaign again when it is resumed", async () => {
    const campaignId = await seedCampaigns();
    await campaignService.pause(organization.organizationId, campaignId);

    await build({ offer: "Collects unpaid money" });
    expect(plannedTitles()).toEqual(new Set(["Studio owner"]));

    forgetRuns();
    await campaignService.resume(organization.organizationId, campaignId);
    await settle(2 * time.ONE_HOUR);
    expect(plannedTitles()).toEqual(new Set(["Bookkeeper"]));
  });
});
