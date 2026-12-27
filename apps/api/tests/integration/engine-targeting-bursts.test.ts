import type { Prisma, Product } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { KeywordsWithoutRoomResponseSchema } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import fc from "fast-check";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineMessage } from "../../src/engine/messages.js";
import { env, failNextSend, resetRateLimitFakes, sentJobs } from "../helpers/cloudflare-workers.js";
import { failNextObjectCall } from "../helpers/durable-objects.js";
import { batchOf, delivery } from "../helpers/engine-batch.js";
import { seedLead } from "../helpers/engine-leads.js";
import { answerBrands } from "../helpers/engine-profile.js";
import { EngineQueue } from "../helpers/engine-queue.js";
import { newSignal, resetEngine } from "../helpers/engine-source.js";
import { answerGrades } from "../helpers/grader.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { PaidCalls } from "../helpers/paid-calls.js";
import { sessionClient, sessionFor } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
  process.env.SOCIALDATA_API_KEY = "socialdata-test-key";
  process.env.TREG_TOKEN = "treg-test-token";

  return { mockGetSession: vi.fn<() => Promise<unknown>>() };
});

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { settleTargetingJob } = await import("../../src/engine/jobs/settle-targeting.job.js");
const { resumePaidWork } = await import("../../src/engine/preview/resume-paid-work.js");
const { profileConstants } = await import("../../src/engine/profile/constants.js");
const { BUYER_SOURCES, competitorSearches, liveOf } =
  await import("../../src/engine/profile/searches.js");
const { storeSignals } = await import("../../src/engine/signals.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");
const { updateTrackingTool } = await import("../../src/engine/tools/update-tracking.tool.js");
const { claimOnce, readClaim, releaseClaim, replaceClaim } =
  await import("../../src/lib/claims.js");

const web = sessionClient(app, mockGetSession);

const QUIET_MS = time.TWO_MINUTES;
const LONGEST_WAIT_MS = time.TEN_MINUTES;
const SESSION_EXPIRES_MS = time.FIFTEEN_MINUTES;
const PLANNED = ["job_change", "decision_maker", "job_opening"] as const;
const PLANNED_CALLS = ["jobs", "model:event_plan", "people"];
const LOGO = "https://media.brand.dev/twin.png";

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

const namesakes = ["namesake_old", "namesake_new"].map((xHandle) => ({
  name: "Namesake",
  domain: null,
  linkedinUrl: null,
  xHandle,
  logoUrl: null,
}));

type TrackedChange = "add_competitors" | "remove_competitors";

let organization: OrganizationRoster;
let paid: PaidCalls;
let productId: string;
let queue: EngineQueue;

async function seedProduct(
  data: Partial<Prisma.ProductUncheckedCreateInput> = {},
): Promise<Product> {
  productId = randomUUID();
  await prisma.product.create({
    data: {
      id: productId,
      organizationId: organization.organizationId,
      url: `https://${productId}.example`,
      name: "Acme",
      description: "Reminds late payers",
      offer: "Chases invoices",
      icp: "Small studios",
      voice: "Warm",
      competitors: [],
      painPoints: ["clients pay late"],
      exclusions: [],
      keywords: [],
      targetTitles: ["Studio owner"],
      trackedEvents: [...PLANNED],
      status: "ready",
      ...data,
    },
  });

  return stored();
}

async function stored(): Promise<Product> {
  const product = await repositories.product.findById(productId);
  assert.ok(product !== null);

  return product;
}

async function seedWatched(
  data: Partial<Prisma.ProductUncheckedCreateInput> = {},
): Promise<Product> {
  await seedProduct({ keywords: ["late invoices"], competitors: [rival], ...data });
  sentJobs.push({
    type: "targeting.apply",
    productId,
    changedAt: new Date().toISOString(),
    addedCompetitors: ["rival.example"],
    addedKeywords: ["late invoices"],
    haveTargetsChanged: true,
    removedCompetitors: [],
    removedKeywords: [],
  });
  await queue.deliverNext();
  queue.lose("query.poll");
  await queue.deliverNext();
  queue.lose("query.poll");
  await expectSearchesToMatch();
  await prisma.product.update({
    where: { id: productId },
    data: { updatedAt: new Date(Date.now() - time.ONE_DAY) },
  });
  forgetRuns();

  return stored();
}

function forgetRuns(): void {
  queue.ran.length = 0;
  paid.calls.length = 0;
}

async function send(
  changes: UpdateProductBody,
  user: keyof Omit<OrganizationRoster, "organizationId"> = "owner",
): Promise<Response> {
  resetRateLimitFakes();
  return web(
    organization[user],
    "PATCH",
    `/organizations/${organization.organizationId}/product`,
    changes,
  );
}

async function save(changes: UpdateProductBody): Promise<void> {
  expect((await send(changes)).status).toBe(httpStatus.OK);
}

async function withoutRoom() {
  resetRateLimitFakes();
  const path = `/organizations/${organization.organizationId}/product/keywords-without-room`;
  const res = await web(organization.owner, "GET", path);
  expect(res.status).toBe(httpStatus.OK);

  return KeywordsWithoutRoomResponseSchema.parse(await res.json()).data;
}

async function track(change: Partial<Record<TrackedChange, string[]>>): Promise<void> {
  const { organizationId, owner } = organization;
  await updateTrackingTool.call({ organizationId, role: "owner", userId: owner.id }, change);
}

function pass(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function whileQueueIsDown(run: () => Promise<void>): Promise<void> {
  const refusal = new Error("Queue is down");
  const sends = [
    vi.spyOn(env.JOBS, "send").mockRejectedValue(refusal),
    vi.spyOn(env.JOBS, "sendBatch").mockRejectedValue(refusal),
  ];

  await expect(run()).rejects.toThrow(refusal);

  for (const send of sends) {
    send.mockRestore();
  }
}

async function openSetupAgain(): Promise<void> {
  await whileQueueIsDown(async () => resumePaidWork(organization.organizationId));
  await expect(stored()).resolves.toMatchObject({ onboardingStep: "payment" });
}

async function finishSetup(): Promise<void> {
  await resumePaidWork(organization.organizationId);
  await queue.runFor(time.THIRTY_MINUTES);
  await expect(stored()).resolves.toMatchObject({ onboardingStep: null, status: "ready" });
}

async function liveSubscriptions() {
  return liveOf(await repositories.productQuery.listByProductId(productId));
}

async function liveSearches() {
  return (await liveSubscriptions()).map(({ query: { source, spec } }) => ({ source, spec }));
}

async function wantedAndLive() {
  const { competitors, keywords, targetTitles, trackedEvents } = await stored();
  const subscriptions = await liveSubscriptions();
  const live = subscriptions.map(({ query }) => query);
  const phrases = BUYER_SOURCES.map((source) =>
    subscriptions
      .flatMap(({ origin, query: { source: from, spec } }) =>
        origin !== "planned" && spec.type === "phrase" && from === source ? [spec.phrase] : [],
      )
      .toSorted(),
  );
  const watched = live.flatMap(({ spec }) =>
    spec.type === "competitor" || spec.type === "followers" ? [spec] : [],
  );
  const people = live.flatMap(({ spec }) =>
    spec.type === "people" ? [{ event: spec.event, titles: spec.titles }] : [],
  );
  const titles =
    targetTitles.length === 0 ? ["buyer"] : targetTitles.map((title) => title.toLowerCase());
  const lastOfEachName = new Map(competitors.map((competitor) => [competitor.name, competitor]));
  const on = (event: (typeof PLANNED)[number]) => trackedEvents?.includes(event) === true;
  const byText = (left: unknown, right: unknown) =>
    JSON.stringify(left).localeCompare(JSON.stringify(right));

  return {
    live: {
      competitors: watched.toSorted(byText),
      jobs: live.filter(({ spec }) => spec.type === "jobs").length,
      people: people.toSorted(byText),
      phrases,
    },
    wanted: {
      competitors: [...lastOfEachName.values()]
        .flatMap(competitorSearches)
        .map(({ spec }) => spec)
        .toSorted(byText),
      jobs: on("job_opening") ? 1 : 0,
      people: [
        ...(on("decision_maker") ? [{ event: "decision_maker", titles: [] }] : []),
        ...(on("job_change") ? [{ event: "job_change", titles }] : []),
      ].toSorted(byText),
      phrases: BUYER_SOURCES.map(() => keywords.toSorted()),
    },
  };
}

async function expectSearchesToMatch(): Promise<void> {
  const { live, wanted } = await wantedAndLive();
  expect(live).toEqual(wanted);
}

function runs() {
  return {
    apply: queue.count("targeting.apply"),
    events: queue.count("events.plan"),
    polls: queue.count("query.poll"),
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  paid = new PaidCalls();
  answerBrands({
    "rival.example": { linkedin: rival.linkedinUrl, x: "https://x.com/rival" },
    "twin.example": async () => ({
      icon: { dark: null, light: { url: LOGO } },
      socials: { linkedin: twin.linkedinUrl },
    }),
  });
  queue = new EngineQueue();
  await resetEngine();
  organization = await seedPaidOrganization();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await removeSeededOrganizations();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("a burst of targeting changes (integration)", () => {
  it("starts one run for ten changes of the targets, with the final values", async () => {
    await seedWatched();

    for (let index = 1; index <= 10; index += 1) {
      await save({ targetTitles: [`Title ${String(index)}`], targetLocations: ["Germany"] });
      await queue.runFor(time.TEN_SECONDS);
    }

    expect(paid.calls).toEqual([]);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toEqual({ apply: 1, events: 1, polls: 3 });
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.inputs("model:event_plan")).toMatchObject([
      { targets: { titles: ["Title 10"], locations: ["Germany"] } },
    ]);
    expect(paid.count("people")).toBe(2);
    expect(paid.inputs("people")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ job_title: ["title 10"], location: ["Germany"] }),
      ]),
    );
    expect(paid.kinds()).toEqual(PLANNED_CALLS);
    await expectSearchesToMatch();
  });

  // The settings send every field in a request of its own.
  it("starts one run for ten changes across the fields, with the final values", async () => {
    await seedWatched();
    const changes: UpdateProductBody[] = [
      { targetTitles: ["Studio owner", "Bookkeeper"] },
      { targetIndustries: ["Design"] },
      { targetLocations: ["Germany"] },
      { targetCompanyTypes: ["Startup"] },
      { targetCompanySizes: ["1-10"] },
      { targetCompanySizes: ["1-10", "11-50"] },
      { exclusions: ["agencies"] },
      { targetCompanyTypes: [] },
      { targetLocations: ["Germany", "Austria"] },
      { targetTitles: ["Bookkeeper"] },
    ];

    for (const change of changes) {
      await save(change);
      await queue.runFor(time.TEN_SECONDS);
    }

    expect(paid.calls).toEqual([]);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    expect(paid.inputs("model:event_plan")).toMatchObject([
      {
        targets: {
          industries: ["Design"],
          locations: ["Austria", "Germany"],
          titles: ["Bookkeeper"],
        },
      },
    ]);
    expect(paid.kinds()).toEqual(PLANNED_CALLS);
    await expectSearchesToMatch();
  });

  it("costs nothing when a suggestion is stored field by field, and undone the same way", async () => {
    await seedWatched({ targetTitles: [] });
    const suggestion: UpdateProductBody[] = [
      { targetTitles: ["Studio owner"] },
      { targetIndustries: ["Design"] },
      { targetLocations: ["Germany"] },
      { targetCompanyTypes: ["Startup"] },
      { targetCompanySizes: ["1-10"] },
    ];
    const undo: UpdateProductBody[] = [
      { targetTitles: [] },
      { targetIndustries: [] },
      { targetLocations: [] },
      { targetCompanyTypes: [] },
      { targetCompanySizes: [] },
    ];

    for (const change of suggestion) {
      await save(change);
    }

    await queue.runFor(time.ONE_MINUTE);

    for (const change of undo) {
      await save(change);
    }

    await queue.runFor(time.ONE_HOUR);
    expect(paid.calls).toEqual([]);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    expect(queue.jobs()).toEqual([]);
  });

  it("tells which keywords have no room only once the searches follow the change", async () => {
    const product = await seedWatched();

    for (let index = 1; index < profileConstants.trackingLimits.linkedin; index += 1) {
      const spec = { type: "phrase", phrase: `planned phrase ${String(index)}` } as const;
      await subscribeProduct({ product, source: "linkedin", kind: "asking", spec }, new Date());
    }

    await save({ keywords: ["late invoices", "unpaid invoices"] });
    await expect(withoutRoom()).resolves.toEqual([]);
    await queue.runFor(QUIET_MS - time.ONE_SECOND);
    await expect(withoutRoom()).resolves.toEqual([]);

    await queue.runFor(time.TEN_MINUTES);
    await expect(withoutRoom()).resolves.toEqual([
      { keyword: "unpaid invoices", sources: ["linkedin"] },
    ]);
  });

  it.each<[string, UpdateProductBody, UpdateProductBody]>([
    ["targets", { targetTitles: [] }, { targetTitles: ["Studio owner"] }],
    ["who to skip", { exclusions: ["agencies"] }, { exclusions: [] }],
    ["a signal", { trackedEvents: ["job_change"] }, { trackedEvents: [...PLANNED] }],
    [
      "a new keyword",
      { keywords: ["late invoices", "unpaid invoices"] },
      { keywords: ["late invoices"] },
    ],
    ["a removed keyword", { keywords: [] }, { keywords: ["late invoices"] }],
    ["a new competitor", { competitors: [rival, twin] }, { competitors: [rival] }],
    ["a removed competitor", { competitors: [] }, { competitors: [rival] }],
  ])("costs nothing when %s goes back to what it was", async (_case, change, undo) => {
    await seedWatched();
    await subscribeProduct(
      {
        product: await stored(),
        source: "reddit",
        kind: "asking",
        spec: { type: "phrase", phrase: "planned phrase" },
      },
      new Date(Date.now() - time.ONE_HOUR),
    );
    await queue.runFor(time.ONE_MINUTE);
    const before = await liveSearches();
    forgetRuns();

    await save(change);
    await queue.runFor(time.ONE_MINUTE);
    await save(undo);
    await queue.runFor(time.ONE_HOUR);

    expect(paid.calls).toEqual([]);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    await expect(liveSearches()).resolves.toEqual(before);
    expect(queue.jobs()).toEqual([]);
  });

  it.each<[string, () => Promise<void>]>([
    ["in the settings", async () => save({ competitors: [rival, { ...twin, logoUrl: LOGO }] })],
    ["by the assistant", async () => track({ add_competitors: ["twin.example"] })],
  ])("starts nothing when only a logo is filled %s, also next to a change", async (_case, fill) => {
    await seedWatched();
    await save({ competitors: [rival, twin] });
    await queue.runFor(time.TEN_MINUTES);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    forgetRuns();

    await fill();
    await expect(stored()).resolves.toMatchObject({
      competitors: [rival, { ...twin, logoUrl: LOGO }],
    });
    expect(queue.jobs()).toEqual([]);

    await save({ keywords: ["late invoices", "unpaid invoices"] });
    await save({ competitors: [rival, twin] });
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toEqual({ apply: 1, events: 0, polls: 3 });
    expect(paid.kinds()).toEqual(["search:linkedin", "search:reddit", "search:x"]);
    await expectSearchesToMatch();
  });

  it("costs nothing when the default signal of a product that never chose is switched off and on", async () => {
    await seedProduct({ trackedEvents: undefined });

    await save({ trackedEvents: [] });
    pass(time.ONE_MINUTE);
    await save({ trackedEvents: ["funding"] });
    await queue.runFor(time.ONE_HOUR);

    expect(paid.calls).toEqual([]);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
  });

  it("searches for a keyword that stays and reads a competitor that stays, once the wait ends", async () => {
    await seedProduct();

    await save({ keywords: ["unpaid invoices"] });
    pass(time.TEN_SECONDS);
    await save({ competitors: [rival] });
    await queue.runFor(QUIET_MS - time.ONE_SECOND);
    expect(paid.calls).toEqual([]);

    await queue.runFor(time.ONE_MINUTE);

    expect(runs()).toEqual({ apply: 1, events: 0, polls: 5 });
    expect(paid.kinds()).toEqual([
      "competitor:linkedin",
      "competitor:x",
      "search:linkedin",
      "search:reddit",
      "search:x",
    ]);
    expect(paid.inputs("competitor:linkedin")).toEqual([rival.linkedinUrl]);
    expect(paid.inputs("competitor:x")).toEqual(["rival"]);
    expect(paid.count("search:linkedin")).toBe(1);
    expect(paid.count("search:x")).toBe(1);
    expect(new Set(paid.inputs("search:reddit"))).toEqual(new Set(["unpaid invoices"]));
  });

  it("starts the signals once, also next to a new keyword, and with new targets not twice", async () => {
    await seedProduct({ trackedEvents: [] });

    await save({ trackedEvents: ["job_opening"], keywords: ["unpaid invoices"] });
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    expect(paid.count("model:event_plan")).toBe(1);

    forgetRuns();
    await save({ trackedEvents: [...PLANNED], targetTitles: ["Bookkeeper"] });
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.count("people")).toBe(2);
    await expect(wantedAndLive()).resolves.toMatchObject({ live: { jobs: 1 } });
  });

  it("starts at the latest ten minutes after the first change of someone who keeps editing", async () => {
    await seedWatched();
    const startedAt = Date.now();

    for (let minute = 0; minute < 14; minute += 1) {
      await save({ targetTitles: [`Title ${String(minute)}`] });
      await queue.runFor(time.ONE_MINUTE);
    }

    const [first] = queue.ran.filter(({ type }) => type === "targeting.apply");
    assert.ok(first !== undefined);
    expect(first.ranAt - startedAt).toBeGreaterThanOrEqual(LONGEST_WAIT_MS);
    expect(first.ranAt - startedAt).toBeLessThan(LONGEST_WAIT_MS + time.ONE_MINUTE);
    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toEqual({ apply: 2, events: 2, polls: 2 });
    expect(paid.count("model:event_plan")).toBe(2);
    expect(paid.count("people")).toBe(2);
    await expectSearchesToMatch();
  });

  it("keeps a lead hidden for targets that pass by while an older change is applied", async () => {
    await seedWatched({ targetLocations: ["Portugal"] });
    const { id } = await seedLead(await stored(), {
      lead: { status: "hidden" },
      person: { location: "Berlin, Germany" },
    });

    await save({ keywords: ["unpaid invoices"] });
    await queue.runFor(QUIET_MS - time.ONE_SECOND);
    await queue.deliverNext();
    expect(queue.jobs().map(({ type }) => type)).toEqual(["targeting.apply"]);
    await save({ targetLocations: [] });
    await queue.runFor(time.ONE_MINUTE);
    expect(runs()).toMatchObject({ apply: 1 });
    await save({ targetLocations: ["Portugal"] });
    await queue.runFor(time.ONE_HOUR);

    await expect(repositories.lead.findById(id)).resolves.toMatchObject({ status: "hidden" });
    expect(queue.count("lead.enrich")).toBe(0);
  });

  it("looks a hidden lead that fits the final targets up once, and pays nothing for it", async () => {
    await seedWatched({ targetLocations: ["Portugal"] });
    const { id } = await seedLead(await stored(), {
      lead: { status: "hidden" },
      person: { enrichedAt: new Date(), location: "Berlin, Germany" },
    });

    for (const targetLocations of [[], ["Spain"], ["Germany"], ["Germany", "Spain"]]) {
      await save({ targetLocations });
      await queue.runFor(time.TEN_SECONDS);
    }

    await queue.runFor(time.ONE_HOUR);

    await expect(repositories.lead.findById(id)).resolves.toMatchObject({ status: "ready" });
    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    expect(queue.count("lead.enrich")).toBe(1);
    expect(queue.count("lead.draft")).toBe(0);
    expect(paid.kinds()).toEqual(PLANNED_CALLS);
  });

  it("does not hide a lead that is looked up while targets pass by", async () => {
    await seedWatched();
    const { id: leadId } = await seedLead(await stored(), {
      person: { enrichedAt: new Date(), location: "Berlin, Germany" },
    });

    await save({ targetLocations: ["Portugal"] });
    sentJobs.push({ type: "lead.enrich", leadId });
    await queue.deliverNext();
    expect(queue.count("lead.enrich")).toBe(1);
    await save({ targetLocations: [] });
    await queue.runFor(time.ONE_HOUR);

    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ status: "ready" });
  });

  it.each<[string, string, string, (leadId: string) => EngineMessage, number]>([
    [
      "lower the score of a lead that is looked up",
      "Germany",
      "Portugal",
      (leadId) => ({ type: "lead.enrich", leadId }),
      86,
    ],
    [
      "raise the score of a lead like the rejected ones when a rejection changes",
      "Portugal",
      "Germany",
      (leadId) => ({ type: "rejection.changed", leadId }),
      78,
    ],
  ])("does not %s while targets pass by", async (_case, chosen, passing, job, score) => {
    await seedWatched({ targetLocations: [chosen] });
    const product = await stored();

    for (const location of ["Berlin, Germany", "Hamburg, Germany"]) {
      await seedLead(product, {
        lead: { rejectionCode: "wrong_location", status: "rejected" },
        person: { location },
      });
    }

    const { id: leadId } = await seedLead(product, {
      lead: { topScore: score },
      person: { enrichedAt: new Date(), location: "Munich, Germany" },
    });
    await prisma.signalGrade.updateMany({
      where: { leadId },
      data: {
        filterReason: score === 86 ? null : "like_rejected",
        fit: 80,
        gradedAt: new Date(),
        intent: 90,
        score,
      },
    });

    await save({ targetLocations: [passing] });
    sentJobs.push(job(leadId));
    await queue.deliverNext();
    expect(queue.ran).toHaveLength(1);
    await save({ targetLocations: [chosen] });
    await queue.runFor(time.ONE_HOUR);

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ topScore: score });
  });

  it("does not turn a post down for a word to skip that passes by", async () => {
    await seedWatched();
    const [subscription] = await liveSubscriptions();
    assert.ok(subscription !== undefined);
    answerGrades();

    await save({ exclusions: ["freelancer"] });
    await storeSignals(
      subscription.query,
      [newSignal(randomUUID(), { authorHeadline: "Freelancer in Porto" })],
      new Date(),
    );
    await queue.deliverNext();
    expect(queue.count("signals.grade")).toBe(1);
    await save({ exclusions: [] });

    await expect(
      prisma.signalGrade.findMany({ where: { productId }, select: { filterReason: true } }),
    ).resolves.toEqual([{ filterReason: null }]);
  });

  it("waits for the facts of a company also while no target is chosen for a moment", async () => {
    await seedWatched();
    const { id: companyId } = await repositories.company.findOrCreate({ domain: "orbit.example" });
    const { id: leadId } = await seedLead(await stored(), {
      person: { company: "Orbit", companyId, enrichedAt: new Date() },
    });
    await claimOnce(`engine:company:${companyId}`, time.ONE_DAY);

    await save({ targetTitles: [] });
    sentJobs.push({ type: "lead.enrich", leadId });
    await queue.deliverNext();

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ status: "new" });
    expect(queue.jobs()).toContainEqual({ type: "lead.enrich", companyWaits: 1, leadId });
  });
});

describe("changes that meet a run (integration)", () => {
  const ADDED = { keywords: ["late invoices", "unpaid invoices"] };

  function onNextLoads(
    load: (count: number, find: () => Promise<Product | null>) => Promise<Product | null>,
  ) {
    const findById = repositories.product.findById.bind(repositories.product);
    let count = 0;

    return vi.spyOn(repositories.product, "findById").mockImplementation(async (id) => {
      count += 1;
      return load(count, async () => findById(id));
    });
  }

  it.each<[string, boolean]>([
    ["before", true],
    ["after", false],
  ])(
    "applies a change stored after the wait has ended and %s the product is loaded",
    async (_case, isBefore) => {
      await seedWatched();
      await save(ADDED);
      await queue.runFor(QUIET_MS - time.ONE_SECOND);
      const loads = onNextLoads(async (count, find) => {
        if (count !== 2) {
          return find();
        }

        const early = isBefore ? null : await find();
        await save({ targetTitles: ["Bookkeeper"], competitors: [rival, twin] });
        return early ?? find();
      });

      await queue.deliverNext();
      loads.mockRestore();
      expect(queue.count("targeting.settle")).toBe(1);
      await queue.runFor(time.THIRTY_MINUTES);

      expect(runs()).toMatchObject({ apply: 1, events: 1 });
      expect(paid.count("model:event_plan")).toBe(1);
      expect(paid.count("search:linkedin")).toBe(1);
      expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
      await expectSearchesToMatch();
    },
  );

  it("applies a change stored while the work is queued in a run of its own", async () => {
    await seedWatched();
    await save(ADDED);
    await queue.runFor(QUIET_MS - time.ONE_SECOND);
    const sendBatch = env.JOBS.sendBatch.bind(env.JOBS);
    vi.spyOn(env.JOBS, "sendBatch").mockImplementationOnce(async (messages) => {
      await save({ keywords: ["unpaid invoices"], competitors: [rival, twin] });
      return sendBatch(messages);
    });

    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toEqual({ apply: 2, events: 0, polls: 4 });
    expect(paid.count("search:linkedin")).toBe(1);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    await expectSearchesToMatch();
  });

  it("starts one run for two people who save at the same moment", async () => {
    await seedWatched();
    const { admin, organizationId, owner } = organization;
    mockGetSession
      .mockResolvedValueOnce(sessionFor(owner))
      .mockResolvedValueOnce(sessionFor(admin));
    const patch = async (changes: UpdateProductBody) =>
      app.request(`/api/organizations/${organizationId}/product`, {
        body: JSON.stringify(changes),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });

    const answers = await Promise.all([patch(ADDED), patch({ targetTitles: ["Bookkeeper"] })]);

    expect(answers.map(({ status }) => status)).toEqual([httpStatus.OK, httpStatus.OK]);
    expect(queue.jobs().filter(({ type }) => type === "targeting.settle")).toHaveLength(1);
    await queue.runFor(time.THIRTY_MINUTES);
    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    await expect(stored()).resolves.toMatchObject({ ...ADDED, targetTitles: ["Bookkeeper"] });
    await expectSearchesToMatch();
  });

  it("applies a change that is stored only after the wait it started has ended", async () => {
    await seedWatched();
    const store = repositories.product.updateIfUnchanged.bind(repositories.product);
    vi.spyOn(repositories.product, "updateIfUnchanged").mockImplementationOnce(
      async (product, changes) => {
        await queue.runFor(QUIET_MS);
        return store(product, changes);
      },
    );

    await save(ADDED);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toEqual({ apply: 1, events: 0, polls: 3 });
    await expectSearchesToMatch();
  });

  it("pays once when the message is delivered twice, at once and after a later change", async () => {
    await seedWatched();
    await save({ ...ADDED, targetTitles: ["Bookkeeper"] });
    queue.repeat("targeting.settle");
    queue.repeat("targeting.settle");
    const [first, second, late] = queue.jobs().filter((job) => job.type === "targeting.settle");
    assert.ok(first !== undefined && second !== undefined && late !== undefined);
    queue.lose("targeting.settle");
    pass(QUIET_MS);

    await Promise.all([settleTargetingJob(first), settleTargetingJob(second)]);
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.count("search:linkedin")).toBe(1);

    forgetRuns();
    await save({ keywords: [], trackedEvents: ["job_change"] });
    pass(time.ONE_MINUTE);
    await settleTargetingJob(late);
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toMatchObject({ apply: 1, events: 1 });
    expect(paid.calls).toEqual([]);
    await expectSearchesToMatch();
  });

  it.each<[string, () => void]>([
    [
      "the queue refuses the work",
      () => {
        failNextSend(new Error("Queue is down"));
      },
    ],
    [
      "the end of the wait cannot be stored",
      () => {
        failNextObjectCall({ action: "release", name: `engine:targeting-session:${productId}` });
      },
    ],
    [
      "the applied targeting cannot be stored",
      () => {
        failNextObjectCall({ action: "replace", name: `engine:targeting-applied:${productId}` });
      },
    ],
    [
      "the work is queued and cannot be marked",
      () => {
        failNextObjectCall({ action: "replace", name: `engine:targeting-sent:${productId}` });
      },
    ],
  ])("applies a change once when %s, also next to a later one", async (_case, fail) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedWatched();
    await save({ ...ADDED, targetTitles: ["Bookkeeper"], competitors: [rival, twin] });
    await queue.runFor(QUIET_MS - time.ONE_SECOND);

    fail();
    await queue.deliverNext();
    expect(queue.count("targeting.settle")).toBe(1);
    await save({ keywords: [...ADDED.keywords, "overdue invoices"] });
    await queue.runFor(time.THIRTY_MINUTES);

    expect(queue.count("targeting.settle")).toBeGreaterThan(1);
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.count("people")).toBe(1);
    expect(paid.count("search:linkedin")).toBe(2);
    expect(paid.count("search:x")).toBe(2);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    await expectSearchesToMatch();
  });

  it("starts what a lost message held with the first change after the wait has expired", async () => {
    await seedWatched();
    await save(ADDED);
    queue.lose("targeting.settle");
    await queue.runFor(SESSION_EXPIRES_MS - time.ONE_MINUTE);
    await save({ exclusions: ["agencies"] });
    expect(queue.jobs()).toEqual([]);

    await queue.runFor(time.ONE_MINUTE);
    await save({ competitors: [rival, twin] });
    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toEqual({ apply: 1, events: 0, polls: 4 });
    expect(paid.count("search:linkedin")).toBe(1);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    await expectSearchesToMatch();
  });

  it("refuses the save when the queue refuses the message, and starts the next one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedWatched();
    const before = await stored();

    failNextSend(new Error("Queue is down"));
    const refused = await send({ ...ADDED, trackedEvents: [] });
    expect(refused.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    await expect(refused.json()).resolves.toMatchObject({ message: errors.INTERNAL_SERVER_ERROR });
    await expect(stored()).resolves.toMatchObject({
      keywords: before.keywords,
      trackedEvents: before.trackedEvents,
    });

    await save(ADDED);
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toEqual({ apply: 1, events: 0, polls: 3 });
    await expectSearchesToMatch();
  });

  it("takes every field back when only the new plan of the searches is refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const before = await seedProduct({ trackedEvents: undefined });
    await save({ keywords: ["unpaid invoices"] });

    failNextSend(new Error("Queue is down"));
    const refused = await send({ targetTitles: ["Bookkeeper"], trackedEvents: ["job_change"] });

    expect(refused.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    await expect(stored()).resolves.toEqual({
      ...before,
      keywords: ["unpaid invoices"],
      updatedAt: expect.any(Date),
    });
    await queue.runFor(time.THIRTY_MINUTES);
    expect(runs()).toEqual({ apply: 1, events: 0, polls: 3 });
    expect(paid.count("model:event_plan")).toBe(0);
  });

  it("applies a change whose message and record were stored before competitors had logos", async () => {
    const withoutLogos = (value: unknown) =>
      JSON.stringify(value, (key, item: unknown) => (key === "logoUrl" ? undefined : item));
    await seedWatched();
    const recordKey = `engine:targeting-applied:${productId}`;
    await save({ ...ADDED, competitors: [rival, twin] });
    const [message] = queue.jobs();
    const record = await readClaim(recordKey);
    assert.ok(message !== undefined && record !== null);
    expect(record).toContain('"logoUrl"');
    queue.lose("targeting.settle");
    await replaceClaim(recordKey, time.ONE_YEAR, withoutLogos(JSON.parse(record)));
    pass(QUIET_MS);

    await consumeEngineBatch(batchOf(delivery(randomUUID(), JSON.parse(withoutLogos(message)))));
    await queue.runFor(time.TEN_MINUTES);

    expect(runs()).toEqual({ apply: 1, events: 0, polls: 4 });
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    await expectSearchesToMatch();
  });

  it("does nothing for a product that was deleted during the wait", async () => {
    await seedWatched();
    await save({ ...ADDED, targetTitles: ["Bookkeeper"] });
    await prisma.product.delete({ where: { id: productId } });

    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });
    expect(queue.count("targeting.settle")).toBe(1);
    expect(paid.calls).toEqual([]);
  });
});

describe("changes made outside the settings (integration)", () => {
  async function seedApplied(
    data: Partial<Prisma.ProductUncheckedCreateInput> = {},
  ): Promise<void> {
    await seedWatched(data);
    await save({ keywords: ["late invoices", "unpaid invoices"] });
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toMatchObject({ apply: 1 });
    forgetRuns();
  }

  it("stops a competitor the assistant added once it is removed in the settings", async () => {
    await seedApplied();

    await track({ add_competitors: ["twin.example"] });
    await queue.runFor(time.TEN_MINUTES);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    await save({ competitors: [rival] });
    await queue.runFor(time.TEN_MINUTES);

    await expectSearchesToMatch();
  });

  it("watches a competitor the assistant removed once it is added again in the settings", async () => {
    await seedApplied();

    await track({ remove_competitors: ["rival.example"] });
    await queue.runFor(time.TEN_MINUTES);
    await expectSearchesToMatch();
    await save({ competitors: [rival] });
    await queue.runFor(time.TEN_MINUTES);

    expect(runs()).toMatchObject({ apply: 1 });
    await expectSearchesToMatch();
  });

  it("stops a competitor that a build found once it is removed in the settings", async () => {
    await seedProduct({ description: null, status: "needs_description", icp: "", offer: "" });
    await save({ targetTitles: ["Bookkeeper"] });
    await queue.runFor(time.TEN_MINUTES);
    paid.foundCompetitors.push({ name: "Rival", domain: "rival.example" });
    await save({ description: "Reminds late payers" });
    await queue.runFor(time.TEN_MINUTES);
    await expect(stored()).resolves.toMatchObject({ competitors: [rival], status: "ready" });
    expect((await wantedAndLive()).live.competitors).toHaveLength(2);

    await save({ competitors: [] });
    await queue.runFor(time.TEN_MINUTES);

    expect((await wantedAndLive()).live.competitors).toEqual([]);
  });

  it("stops what was added while the setup was open again once it is removed after it", async () => {
    await seedApplied({ trackedEvents: ["job_change"] });
    const { keywords, trackedEvents } = await stored();
    failNextSend(new Error("Queue is down"));
    await expect(resumePaidWork(organization.organizationId)).rejects.toThrow("Queue is down");
    await expect(stored()).resolves.toMatchObject({ onboardingStep: "payment" });
    await save({
      keywords: [...keywords, "overdue invoices"],
      trackedEvents: ["job_change", "job_opening"],
    });
    await resumePaidWork(organization.organizationId);
    await queue.runFor(time.TEN_MINUTES);
    await expect(stored()).resolves.toMatchObject({ onboardingStep: null, status: "ready" });
    await expect(liveSearches()).resolves.toEqual(
      expect.arrayContaining([
        { source: "reddit", spec: { type: "phrase", phrase: "overdue invoices" } },
        { source: "linkedin", spec: expect.objectContaining({ type: "jobs" }) },
      ]),
    );

    await save({ keywords, trackedEvents: trackedEvents ?? [] });
    await queue.runFor(time.TEN_MINUTES);

    const left = (await liveSearches()).map(({ spec }) => JSON.stringify(spec)).join("\n");
    expect(left).toContain("unpaid invoices");
    expect(left).not.toContain("overdue invoices");
    expect(left).not.toContain('"jobs"');
  });

  const OTHER_TARGETING = { keywords: ["unpaid invoices"], targetTitles: ["Bookkeeper"] };

  it.each<[string, () => Promise<void>]>([
    [
      "in a wait that the refused queue could not end",
      async () => {
        await seedApplied();
        await save(OTHER_TARGETING);
        await openSetupAgain();
      },
    ],
    [
      "while the setup was open again",
      async () => {
        await seedApplied();
        await openSetupAgain();
        await save(OTHER_TARGETING);
      },
    ],
    [
      "while the setup was open again, for the first time ever",
      async () => {
        await seedWatched({ keywords: ["late invoices", "unpaid invoices"] });
        await openSetupAgain();
        await save(OTHER_TARGETING);
      },
    ],
    [
      "while the setup was open again, also when its last step fails",
      async () => {
        await seedApplied();
        await openSetupAgain();
        await save(OTHER_TARGETING);
        failNextObjectCall({ action: "claim", name: `engine:settle-targeting:${productId}` });
      },
    ],
  ])("stops what was removed and replaced %s, and pays once", async (_case, change) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await change();

    await finishSetup();

    await expectSearchesToMatch();
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.inputs("people")).toEqual([expect.objectContaining({ job_title: ["bookkeeper"] })]);
    expect(queue.jobs()).toEqual([]);
  });

  it("costs nothing when a change is undone while the setup is open again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedApplied();
    const { keywords, targetTitles } = await stored();
    await openSetupAgain();
    await save(OTHER_TARGETING);
    await save({ keywords, targetTitles });

    await finishSetup();

    expect(runs()).toMatchObject({ apply: 0 });
    expect(paid.count("model:event_plan")).toBe(0);
    expect(paid.count("people")).toBe(0);
    await expectSearchesToMatch();
  });
});

describe("two competitors with one name and no website (integration)", () => {
  it("reads one of them once, whatever is changed later", async () => {
    await seedProduct({ trackedEvents: [] });
    await save({ competitors: namesakes });
    await queue.runFor(time.TEN_MINUTES);
    expect(paid.inputs("competitor:x")).toEqual(["namesake_new"]);
    forgetRuns();

    await save({ exclusions: ["agencies"] });
    await queue.runFor(time.ONE_MINUTE);
    await save({ exclusions: [] });
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toEqual({ apply: 0, events: 0, polls: 0 });

    await save({ keywords: ["unpaid invoices"] });
    await queue.runFor(time.TEN_MINUTES);
    expect(runs()).toEqual({ apply: 1, events: 0, polls: 3 });
    expect(paid.inputs("competitor:x")).toEqual([]);

    await save({ competitors: namesakes.slice(0, 1) });
    await queue.runFor(time.TEN_MINUTES);
    expect(paid.inputs("competitor:x")).toEqual(["namesake_old"]);
    await expectSearchesToMatch();
  });

  it("keeps the one that is read through a build", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedProduct();
    await save({ competitors: namesakes });
    await queue.runFor(time.TEN_MINUTES);
    forgetRuns();

    await openSetupAgain();
    await resumePaidWork(organization.organizationId);
    await queue.deliverNext();

    expect(queue.count("profile.build")).toBe(1);
    expect((await wantedAndLive()).live.competitors).toEqual([
      { type: "followers", domain: "namesake", xHandle: "namesake_new" },
    ]);
    await queue.runFor(time.THIRTY_MINUTES);
    expect(runs()).toMatchObject({ apply: 0 });
    expect(paid.inputs("competitor:x")).toEqual([]);
  });
});

describe("a burst around a plan that ends or a build (integration)", () => {
  async function startPlan(): Promise<void> {
    const { organizationId } = organization;
    await prisma.organizationSubscription.update({
      where: { organizationId },
      data: { status: "active" },
    });
  }

  async function payAgain(): Promise<void> {
    await startPlan();
    await resumePaidWork(organization.organizationId);
  }

  it.each<[string, number]>([
    ["long after the changes", time.ONE_DAY],
    ["during the wait", time.ONE_MINUTE],
  ])("starts changes made without a plan once when it is paid again %s", async (_case, waitMs) => {
    await seedWatched();
    await endPlan(organization);

    await save({ keywords: ["unpaid invoices"], targetTitles: ["Bookkeeper"] });
    await save({ competitors: [rival, twin] });
    await queue.runFor(waitMs);
    expect(paid.calls).toEqual([]);

    await payAgain();
    await queue.runFor(time.ONE_DAY);

    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.count("people")).toBe(1);
    expect(paid.count("search:linkedin")).toBe(1);
    expect(paid.inputs("competitor:linkedin")).toEqual([twin.linkedinUrl]);
    await expectSearchesToMatch();
  });

  it("plans the signals once when targets change again in the setup that opens after paying", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedWatched();
    await endPlan(organization);
    await save({ targetTitles: ["Accountant"] });
    await queue.runFor(time.ONE_HOUR);
    await startPlan();
    await openSetupAgain();
    await save({ targetTitles: ["Bookkeeper"] });

    await finishSetup();

    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.inputs("people")).toEqual([expect.objectContaining({ job_title: ["bookkeeper"] })]);
    await expectSearchesToMatch();
  });

  it("still applies a change when what the searches follow was forgotten", async () => {
    await seedWatched();
    await endPlan(organization);
    await save({ keywords: ["unpaid invoices"], competitors: [twin] });
    await releaseClaim(`engine:targeting-applied:${productId}`);

    await payAgain();
    await queue.runFor(time.THIRTY_MINUTES);

    expect(runs()).toMatchObject({ apply: 1 });
    await expectSearchesToMatch();
  });

  it("plans the signals once for a save that also starts a build", async () => {
    await seedProduct({ description: null, status: "needs_description", icp: "", offer: "" });

    await save({ description: "Reminds late payers", targetTitles: ["Bookkeeper"] });
    await queue.runFor(time.THIRTY_MINUTES);

    await expect(stored()).resolves.toMatchObject({ status: "ready" });
    expect(queue.count("profile.build")).toBe(1);
    expect(paid.inputs("model:event_plan")).toEqual([
      expect.objectContaining({ targets: expect.objectContaining({ titles: ["Bookkeeper"] }) }),
    ]);
    expect(paid.count("people")).toBe(2);
    expect((await wantedAndLive()).live.people).toEqual([
      { event: "decision_maker", titles: [] },
      { event: "job_change", titles: ["bookkeeper"] },
    ]);
  });
});

describe("any sequence of targeting changes (integration)", () => {
  const change = fc.oneof(
    fc.record({ targetTitles: fc.subarray(["Studio owner", "Bookkeeper"], { maxLength: 1 }) }),
    fc.record({ keywords: fc.subarray(["late invoices", "unpaid invoices"]) }),
    fc.record({ competitors: fc.subarray([rival, twin, ...namesakes]) }),
    fc.record({ trackedEvents: fc.subarray([...PLANNED]) }),
    fc.record({ tone: fc.constantFrom("direct" as const, "professional" as const) }),
  );
  const step = fc.oneof(
    { weight: 5, arbitrary: fc.record({ type: fc.constant("save" as const), changes: change }) },
    {
      weight: 1,
      arbitrary: fc.record({ type: fc.constant("save while planning" as const), changes: change }),
    },
    {
      weight: 4,
      arbitrary: fc.record({
        type: fc.constant("track" as const),
        change: fc.constantFrom<TrackedChange>("add_competitors", "remove_competitors"),
        website: fc.constantFrom("rival.example", "twin.example"),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        type: fc.constant("wait" as const),
        ms: fc.constantFrom<number>(time.TEN_SECONDS, time.TWO_MINUTES, time.TEN_MINUTES),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        type: fc.constantFrom(
          "deliver" as const,
          "lose" as const,
          "repeat" as const,
          "refuse" as const,
        ),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        type: fc.constantFrom("open the setup again" as const, "finish the setup" as const),
      }),
    },
  );
  type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

  async function trySave(changes: UpdateProductBody): Promise<void> {
    const { status } = await send(changes);
    const isBuilding = (await stored()).status === "building";
    expect([
      httpStatus.OK,
      httpStatus.INTERNAL_SERVER_ERROR,
      ...(isBuilding ? [httpStatus.CONFLICT] : []),
    ]).toContain(status);
  }

  async function isSettingUp(): Promise<boolean> {
    const { onboardingStep, status } = await stored();
    return onboardingStep !== null || status === "building";
  }

  async function take(next: Step): Promise<void> {
    switch (next.type) {
      case "save":
        await trySave(next.changes);
        break;
      case "save while planning":
        paid.onModelCall = async () => trySave(next.changes);
        break;
      case "track":
        await track({ [next.change]: [next.website] });
        break;
      case "wait":
        await queue.runFor(next.ms);
        break;
      case "deliver":
        await queue.deliverNext();
        break;
      case "lose":
        queue.lose("targeting.settle");
        break;
      case "repeat":
        queue.repeat("targeting.settle");
        break;
      case "refuse":
        failNextSend(new Error("Queue is down"));
        break;
      case "open the setup again":
        if (!(await isSettingUp())) {
          await openSetupAgain();
        }
        break;
      case "finish the setup":
        if (await isSettingUp()) {
          await Promise.allSettled([resumePaidWork(organization.organizationId)]);
        }
        break;
    }
  }

  const last = fc.constantFrom<UpdateProductBody>(
    { competitors: [], keywords: ["closing keyword"], trackedEvents: [] },
    { competitors: [rival, twin], keywords: ["closing keyword"], trackedEvents: [...PLANNED] },
  );
  const sequence = fc.array(step, { minLength: 6, maxLength: 18 });

  it("leaves the searches that match the stored targeting", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await fc.assert(
      fc.asyncProperty(sequence, last, async (steps, changes) => {
        organization = await seedPaidOrganization();
        queue = new EngineQueue();
        paid.onModelCall = null;
        await seedWatched();

        let isLost = false;

        for (const next of [...steps, { type: "wait" as const, ms: time.ONE_HOUR }]) {
          isLost ||= next.type === "lose";
          await take(next);

          if (!isLost && queue.jobs().length === 0 && !(await isSettingUp())) {
            await expectSearchesToMatch();
          }
        }

        for (let attempt = 0; attempt < 3 && (await isSettingUp()); attempt += 1) {
          await take({ type: "finish the setup" });
          await queue.runFor(time.ONE_HOUR);
        }

        await trySave(changes);
        await save(changes);
        await queue.runFor(time.ONE_HOUR);
        expect(queue.jobs()).toEqual([]);
        await expectSearchesToMatch();
      }),
      { numRuns: 10 },
    );
  }, 120_000);
});
