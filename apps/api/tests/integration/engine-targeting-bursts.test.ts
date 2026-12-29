import type { BuyingEvent, CampaignProduct, Product } from "@huglead/db";
import { errors, httpStatus, time } from "@huglead/shared/constants";
import { KeywordsWithoutRoomResponseSchema } from "@huglead/shared/dtos";
import type { UpdateProductBody } from "@huglead/shared/validators";
import fc from "fast-check";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findCampaignProduct } from "../../src/engine/campaign-product.js";
import type { EngineMessage } from "../../src/engine/messages.js";
import { changeProduct, createProduct, type ProductData } from "../helpers/campaign-product.js";
import { liveSubscriptionsOf, wantedAndLive } from "../helpers/campaign-searches.js";
import { env, failNextSend, resetRateLimitFakes, sentJobs } from "../helpers/cloudflare-workers.js";
import { captureConsoleLines, loggedLines } from "../helpers/console-lines.js";
import { failNextObjectCall } from "../helpers/durable-objects.js";
import { batchOf, delivery } from "../helpers/engine-batch.js";
import { seedLead } from "../helpers/engine-leads.js";
import { answerBrands, whileNextCampaignIsChanged } from "../helpers/engine-profile.js";
import { EngineQueue } from "../helpers/engine-queue.js";
import { newSignal, resetEngine } from "../helpers/engine-source.js";
import { answerFetch } from "../helpers/fetch-routes.js";
import { answerGrades, askedTexts, type GraderRequest } from "../helpers/grader.js";
import {
  endPlan,
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { type PaidCallKind, PaidCalls } from "../helpers/paid-calls.js";
import { sessionClient, sessionFor } from "../helpers/session-client.js";
import { toolCaller } from "../helpers/tool-caller.js";

const { mockGetSession } = vi.hoisted(() => {
  process.env.BASE_URL = "http://localhost:27440";
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
  process.env.SOCIALDATA_API_KEY = "socialdata-test-key";
  process.env.TREG_TOKEN = "treg-test-token";
  process.env.WEBHOOK_SECRET = "webhook-test-secret";

  return { mockGetSession: vi.fn<() => Promise<unknown>>() };
});

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

const { app } = await import("../../src/app.js");
const { env: settings } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { consumeEngineBatch } = await import("../../src/engine/consumer.js");
const { dispatchDueQueries } = await import("../../src/engine/dispatcher.js");
const { settleTargetingJob } = await import("../../src/engine/jobs/settle-targeting.job.js");
const { planMissingEvents } = await import("../../src/engine/missing-events.js");
const { resumePaidWork } = await import("../../src/engine/preview/resume-paid-work.js");
const { profileConstants } = await import("../../src/engine/profile/constants.js");
const { storeSignals } = await import("../../src/engine/signals.js");
const { subscribeProduct } = await import("../../src/engine/subscriptions.js");
const { updateTrackingTool } = await import("../../src/engine/tools/update-tracking.tool.js");
const { claimOnce, readClaim, releaseClaim, replaceClaim } =
  await import("../../src/lib/claims.js");

const web = sessionClient(app, mockGetSession);

const QUIET_MS = time.TWO_MINUTES;
const LONGEST_WAIT_MS = time.TEN_MINUTES;
const LONGEST_HOLD_MS = 2 * time.TEN_MINUTES;
const ROUND_PAUSE_MS = time.TWO_MINUTES;
const SESSION_EXPIRES_MS = time.FIFTEEN_MINUTES;
const PLANNED = ["job_change", "decision_maker", "job_opening"] as const;
const PLANNED_CALLS = ["jobs", "model:event_plan", "people"];
const CALLS_PER_EMPTY_SEARCH = 2;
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

async function seedProduct(data: Partial<ProductData> = {}): Promise<CampaignProduct> {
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
    competitors: [],
    painPoints: ["clients pay late"],
    exclusions: [],
    keywords: [],
    targetTitles: ["Studio owner"],
    trackedEvents: [...PLANNED],
    status: "ready",
    ...data,
  });

  return stored();
}

async function stored(): Promise<CampaignProduct> {
  const product = await findCampaignProduct(productId);
  assert.ok(product !== null);

  return product;
}

async function seedWatched(data: Partial<ProductData> = {}): Promise<CampaignProduct> {
  await seedProduct({ keywords: ["late invoices"], competitors: [rival], ...data });
  sentJobs.push({
    type: "targeting.apply",
    productId,
    campaignId: productId,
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
  await changeProduct(productId, { updatedAt: new Date(Date.now() - time.ONE_DAY) });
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
  version?: number,
): Promise<Response> {
  resetRateLimitFakes();
  const query = version === undefined ? "" : `?version=${String(version)}`;
  return web(
    organization[user],
    "PATCH",
    `/organizations/${organization.organizationId}/product${query}`,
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
  await updateTrackingTool.call(toolCaller(organizationId, { userId: owner.id }), change);
}

function pass(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function tick(ms: number = time.TEN_SECONDS): Promise<void> {
  await dispatchDueQueries();
  await queue.runFor(ms);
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
  return liveSubscriptionsOf(productId);
}

async function liveSearches() {
  return (await liveSubscriptions()).map(({ query: { source, spec } }) => ({ source, spec }));
}

async function expectSearchesToMatch(): Promise<void> {
  const { live, wanted } = await wantedAndLive(await stored());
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

describe.each<[string, UpdateProductBody, UpdateProductBody]>([
  ["a competitor", { competitors: [rival] }, { competitors: [] }],
  [
    "the company",
    { ownAccounts: { companyXHandle: "Rival" } },
    { ownAccounts: { companyXHandle: null } },
  ],
  [
    "a person",
    { ownAccounts: { personalXHandle: "rival" } },
    { ownAccounts: { personalXHandle: null } },
  ],
])("the X handle of %s that X doesn't know (integration)", (_whose, add, remove) => {
  let requests: Request[];

  async function runMinutes(minutes: number): Promise<void> {
    for (let minute = 0; minute < minutes; minute += 1) {
      await tick(time.ONE_MINUTE);
    }
  }

  beforeEach(async () => {
    requests = answerFetch(
      "https://treg.to/call/getxapi.x.user.followers?userName=rival",
      () => new Response("Could not find user", { status: httpStatus.NOT_FOUND }),
    );
    await seedProduct();
    await save(add);
    await runMinutes(10);
    expect(requests).toHaveLength(1);
  });

  it.each([0, 1, 10])(
    "is asked for once more when it is added again after %i minutes",
    async (minutes) => {
      await save(remove);
      await runMinutes(minutes);
      await save(add);
      await runMinutes(10);

      expect(requests).toHaveLength(2);
    },
  );

  it("is not asked for again when anything else is saved", async () => {
    await save({ ...add, keywords: ["late invoices"] });
    await save({ competitors: [...(add.competitors ?? []), twin] });
    await save({ ownAccounts: { companyLinkedinUrl: null } });
    await runMinutes(10);

    expect(requests).toHaveLength(1);
  });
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
      "employees:search",
      "search:linkedin",
      "search:reddit",
      "search:x",
    ]);
    expect(paid.inputs("competitor:linkedin")).toEqual([rival.linkedinUrl]);
    expect(paid.inputs("competitor:x")).toEqual(["rival"]);
    expect(paid.count("employees:search")).toBe(1);
    expect(paid.count("search:linkedin")).toBe(CALLS_PER_EMPTY_SEARCH);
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
    await expect(wantedAndLive(await stored())).resolves.toMatchObject({ live: { jobs: 1 } });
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
    await tick();

    expect(runs()).toEqual({ apply: 2, events: 2, polls: 1 });
    expect(paid.count("model:event_plan")).toBe(2);
    expect(paid.inputs("people")).toEqual([expect.objectContaining({ job_title: ["title 13"] })]);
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
});

describe("a weekly read next to changes of its signal (integration)", () => {
  const ON = { trackedEvents: ["job_change"] } satisfies UpdateProductBody;
  const OFF = { trackedEvents: [] } satisfies UpdateProductBody;
  const READ_ONCE: PaidCallKind[] = ["people"];

  async function seedRead(ageMs: number, choice: UpdateProductBody = ON): Promise<void> {
    await seedWatched({ competitors: [], keywords: [], ...choice });
    pass(ageMs);
  }

  async function offAndOn(): Promise<void> {
    await save(OFF);
    await tick();
    await save(ON);
    await tick();
  }

  async function restOfTheWeek(): Promise<void> {
    for (let passed = 0; passed < time.THIRTY_MINUTES; passed += time.FIVE_MINUTES) {
      await tick(time.FIVE_MINUTES);
    }

    for (let day = 1; day <= 6; day += 1) {
      await tick(time.ONE_DAY);
    }
  }

  function paidKinds(): PaidCallKind[] {
    return paid.calls.map(({ kind }) => kind).toSorted();
  }

  it.each<[string, PaidCallKind[], () => Promise<void>]>([
    ["once when nobody touches the signal", READ_ONCE, async () => tick()],
    ["once when the signal goes off and on", READ_ONCE, offAndOn],
    [
      "once when the signal goes off and on ten times",
      READ_ONCE,
      async () => {
        for (let round = 0; round < 10; round += 1) {
          await offAndOn();
        }
      },
    ],
    [
      "once when the message that ends the wait is delivered twice",
      READ_ONCE,
      async () => {
        await save(OFF);
        queue.repeat("targeting.settle");
        await tick();
        await save(ON);
      },
    ],
    [
      "once when the wait cannot be read for a moment",
      READ_ONCE,
      async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        await save(OFF);
        failNextObjectCall({ action: "read", name: `engine:targeting-session:${productId}` });
        await tick();
        await save(ON);
      },
    ],
    [
      "once when the signal goes on again after the wait",
      READ_ONCE,
      async () => {
        await save(OFF);
        await tick(time.FIVE_MINUTES);
        await tick(time.FIVE_MINUTES);
        await save(ON);
      },
    ],
    [
      "once when it finds the signal off, which goes on again after the wait",
      READ_ONCE,
      async () => {
        await dispatchDueQueries();
        await save(OFF);
        await tick(time.FIVE_MINUTES);
        await tick(time.FIVE_MINUTES);
        await save(ON);
      },
    ],
    [
      "not at all when the signal goes off for good",
      [],
      async () => {
        await save(OFF);
      },
    ],
  ])("pays for a due read %s", async (_case, expected, change) => {
    await seedRead(time.ONE_WEEK);

    await change();
    await restOfTheWeek();

    expect(paidKinds()).toEqual(expected);
  });

  it("pays nothing when the signal goes off and on while no read is due", async () => {
    await seedRead(time.ONE_MINUTE);

    await offAndOn();
    await tick(time.THIRTY_MINUTES);
    await tick(time.FIVE_MINUTES);

    expect(paidKinds()).toEqual([]);
  });

  it.each([
    ["right after the wait", 0],
    ["while the work fails once", 1],
    ["while the work fails twice", 2],
  ])("reads only the new titles when the cron runs %s", async (_case, failures) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedRead(time.ONE_WEEK);
    await save(OFF);
    await tick();
    await save({ ...ON, targetTitles: ["Bookkeeper"] });
    pass(QUIET_MS);
    await queue.deliverNext();
    expect(queue.jobs()).toContainEqual(expect.objectContaining({ type: "targeting.apply" }));

    const drop = vi.spyOn(repositories.productQuery, "drop");

    for (let failure = 0; failure < failures; failure += 1) {
      drop.mockRejectedValueOnce(new Error("D1 is down"));
    }

    await dispatchDueQueries();
    await queue.deliverTogether();

    for (let passed = 0; passed < time.TWO_MINUTES; passed += time.TEN_SECONDS) {
      await tick();
    }

    await restOfTheWeek();

    expect(queue.count("targeting.apply")).toBe(failures + 1);
    expect(paid.inputs("people")).toEqual([expect.objectContaining({ job_title: ["bookkeeper"] })]);
    expect(paid.count("model:event_plan")).toBe(1);
    await expectSearchesToMatch();
  });

  it("reads a new signal once that goes off for a moment while it is planned", async () => {
    await seedRead(time.ONE_MINUTE, OFF);
    paid.onModelCall = async () => save(OFF);

    await save(ON);
    await queue.runFor(QUIET_MS + time.TEN_SECONDS);
    await tick();
    expect(paidKinds()).toEqual(["model:event_plan"]);
    await save(ON);
    await restOfTheWeek();

    expect(paidKinds()).toEqual(["model:event_plan", ...READ_ONCE]);
  });
});

describe("a signal that goes off and on again after the wait (integration)", () => {
  const OFF = { trackedEvents: [] } satisfies UpdateProductBody;
  const JOB_CHANGE = { trackedEvents: ["job_change"] } satisfies UpdateProductBody;
  const FUNDING = { trackedEvents: ["funding"] } satisfies UpdateProductBody;

  async function settled(changes: UpdateProductBody): Promise<void> {
    await save(changes);
    await queue.runFor(time.FIVE_MINUTES);
  }

  async function settledWithTick(changes: UpdateProductBody): Promise<void> {
    await settled(changes);
    await tick();
  }

  async function seedReadThisWeek(on: UpdateProductBody): Promise<void> {
    await seedWatched({ competitors: [], keywords: [], ...on });
    pass(time.ONE_WEEK);
    await tick();
    expect(paid.calls).not.toEqual([]);
    forgetRuns();
  }

  function paidKinds(): PaidCallKind[] {
    return paid.calls.map(({ kind }) => kind).toSorted();
  }

  it.each<[BuyingEvent[], PaidCallKind[]]>([
    [["job_change"], ["people"]],
    [["decision_maker"], ["people"]],
    [["job_opening", "hiring_surge"], ["jobs"]],
    [["funding"], ["search:web"]],
    [
      ["job_change", "decision_maker", "job_opening", "hiring_surge", "funding"],
      ["jobs", "people", "people", "search:web"],
    ],
  ])("pays nothing for %j, three times in a row, until the next read is due", async (on, reads) => {
    const signals = { trackedEvents: on };
    await seedReadThisWeek(signals);

    for (let round = 0; round < 3; round += 1) {
      await settledWithTick(OFF);
      await settledWithTick(signals);
      expect(paid.calls).toEqual([]);
    }

    await expect(liveSubscriptions()).resolves.toHaveLength(reads.length);
    pass(time.ONE_WEEK);
    await tick();
    await tick();
    expect(paidKinds()).toEqual(reads);
  });

  it.each<[string, () => Promise<void>]>([
    ["no cron runs in between", async () => settled(OFF)],
    [
      "the plan is delivered twice",
      async () => {
        await save(OFF);
        await queue.deliverNext();
        queue.repeat("events.plan");
        await queue.runFor(time.FIVE_MINUTES);
        expect(queue.count("events.plan")).toBe(2);
        await tick();
      },
    ],
    [
      "dropping its search fails once",
      async () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(repositories.productQuery, "drop").mockRejectedValueOnce(new Error("D1 is down"));
        await settledWithTick(OFF);
        expect(queue.count("events.plan")).toBe(2);
      },
    ],
  ])("pays nothing when %s", async (_case, switchOff) => {
    await seedReadThisWeek(JOB_CHANGE);

    await switchOff();
    await expect(liveSubscriptions()).resolves.toEqual([]);
    await settledWithTick(JOB_CHANGE);

    expect(paid.calls).toEqual([]);
    await expectSearchesToMatch();
  });

  it.each([
    ["a week after its last read when it comes back before", time.ONE_DAY, [0, 0, 1, 1]],
    ["at once when it became due while the signal was off", 8 * time.ONE_DAY, [1, 1, 1, 2]],
  ])("reads %s", async (_case, offMs, expected) => {
    await seedReadThisWeek(JOB_CHANGE);
    await settledWithTick(OFF);
    pass(offMs);
    await settledWithTick(JOB_CHANGE);
    const reads = [paid.count("people")];

    for (const days of [5, 1, 1]) {
      pass(days * time.ONE_DAY);
      await tick();
      reads.push(paid.count("people"));
    }

    expect(reads).toEqual(expected);
    expect(paid.count("model:event_plan")).toBe(0);
  });

  it.each<UpdateProductBody>([
    { targetTitles: ["Bookkeeper"] },
    { offer: "Collects debts" },
    { idealCustomer: "Large studios" },
    { description: "Collects late payments" },
    { painPoints: ["nobody answers"] },
  ])("plans and reads once when %j is saved while it is off", async (changes) => {
    await seedReadThisWeek(FUNDING);
    await settledWithTick(OFF);
    await settledWithTick(changes);
    paid.foundNews.splice(0, 1, "clinic raises funding");

    await settledWithTick(FUNDING);
    await tick();

    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.inputs("search:web")).toEqual(["clinic raises funding"]);
  });

  it.each<[string, UpdateProductBody, UpdateProductBody]>([
    ["while it stays on", { targetTitles: ["Bookkeeper"] }, { targetTitles: ["Studio owner"] }],
    [
      "in the saves that switch it off and on",
      { ...OFF, targetTitles: ["Bookkeeper"] },
      { ...JOB_CHANGE, targetTitles: ["Studio owner"] },
    ],
  ])(
    "plans again, without the week's read, for targets that change and return %s",
    async (_case, change, back) => {
      await seedReadThisWeek(JOB_CHANGE);
      await settledWithTick(change);
      forgetRuns();

      await settledWithTick(back);

      expect(paidKinds()).toEqual(["model:event_plan"]);
      await expectSearchesToMatch();
    },
  );

  it.each<[string, () => Promise<void>]>([
    [
      "while the setup holds them back",
      async () => {
        await openSetupAgain();
        await save({ targetTitles: ["Bookkeeper"] });
        await save(OFF);
        await queue.deliverNext();
        await finishSetup();
      },
    ],
    [
      "while the setup takes them back",
      async () => {
        await openSetupAgain();
        await save({ ...OFF, targetTitles: ["Bookkeeper"] });
        await queue.runFor(time.ONE_SECOND);
        await save(JOB_CHANGE);
        await queue.runFor(time.ONE_SECOND);
        await save({ ...OFF, targetTitles: ["Studio owner"] });
        await queue.runFor(time.ONE_SECOND);
        await finishSetup();
      },
    ],
    [
      "after their settling was lost",
      async () => {
        await save({ ...OFF, targetTitles: ["Bookkeeper"] });
        queue.lose("targeting.settle");
        pass(time.THIRTY_MINUTES);
        sentJobs.push({ type: "events.plan", productId, campaignId: productId });
        await queue.runFor(time.ONE_SECOND);
      },
    ],
    [
      "while they are being applied",
      async () => {
        await save(OFF);
        await queue.deliverNext();
        const late = queue.jobs();
        queue.lose("events.plan");
        await save({ targetTitles: ["Bookkeeper"] });
        await queue.deliverNext();
        sentJobs.unshift(...late);
        await queue.runFor(time.FIVE_MINUTES);
      },
    ],
  ])("plans for new targets when the signal goes off %s", async (_case, change) => {
    await seedReadThisWeek(JOB_CHANGE);
    await change();
    forgetRuns();

    await settledWithTick(JOB_CHANGE);

    expect(paidKinds()).toContain("model:event_plan");
    await expectSearchesToMatch();
  });

  async function loseFundingSearch(): Promise<void> {
    const live = await liveSubscriptions();
    const funding = live.find(({ query }) => query.source === "web");
    assert.ok(funding !== undefined);
    await repositories.productQuery.drop({
      campaignId: productId,
      now: new Date(),
      queryId: funding.queryId,
    });
  }

  it.each<[string, () => Promise<void>, () => Promise<void>]>([
    ["died", async () => undefined, loseFundingSearch],
    [
      "was never planned",
      async () => {
        paid.foundNews.length = 0;
      },
      async () => undefined,
    ],
  ])("pays nothing for a signal while a funding search %s", async (_case, before, after) => {
    await before();
    await seedReadThisWeek({ trackedEvents: ["job_change", "funding"] });
    await after();

    for (let round = 0; round < 2; round += 1) {
      await settledWithTick(FUNDING);
      await settledWithTick({ trackedEvents: ["job_change", "funding"] });
    }

    expect(paid.calls).toEqual([]);
    await expectSearchesToMatch();
  });

  function refusePlan(): void {
    const status = httpStatus.PAYMENT_REQUIRED;
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status }));
  }

  async function saveWhileModelIsDown(changes: UpdateProductBody): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      vi.mocked(fetch).mockRejectedValueOnce(new Error("The model is down"));
    }

    await save(changes);
    await queue.runFor(time.TEN_MINUTES);
  }

  it.each<[string, () => Promise<void>, PaidCallKind[]]>([
    [
      "is refused, for a signal that went on meanwhile",
      async () => {
        await seedProduct(OFF);
        refusePlan();
        await settled(JOB_CHANGE);
        refusePlan();
        await settled({ trackedEvents: ["decision_maker"] });
        await queue.runFor(time.FIFTEEN_MINUTES);
      },
      ["model:event_plan", "people"],
    ],
    [
      "fails for good, at the next change of a signal",
      async () => {
        await seedReadThisWeek(JOB_CHANGE);
        await saveWhileModelIsDown({ trackedEvents: ["job_change", "funding"] });
        await settledWithTick(FUNDING);
        await settledWithTick({ trackedEvents: ["job_change", "funding"] });
      },
      ["model:event_plan", "search:web"],
    ],
    [
      "finds no model key, at the next change of a signal",
      async () => {
        await seedReadThisWeek(JOB_CHANGE);
        const { OPENROUTER_API_KEY } = settings;
        settings.OPENROUTER_API_KEY = undefined;
        await settled({ trackedEvents: ["job_change", "funding"] });
        settings.OPENROUTER_API_KEY = OPENROUTER_API_KEY;
        await settledWithTick(FUNDING);
        await settledWithTick({ trackedEvents: ["job_change", "funding"] });
      },
      ["model:event_plan", "search:web"],
    ],
    [
      "came while its signal was off for a moment",
      async () => {
        await seedReadThisWeek(JOB_CHANGE);
        const track = async (...trackedEvents: BuyingEvent[]) => {
          await changeProduct(productId, { trackedEvents });
        };
        paid.onModelCall = async () => track("job_change");
        await settled({ trackedEvents: ["job_change", "funding"] });
        await track("job_change", "funding");
        await settled(FUNDING);
        await settledWithTick({ trackedEvents: ["job_change", "funding"] });
      },
      ["model:event_plan", "model:event_plan", "search:web"],
    ],
    [
      "fails for good, at the next daily check",
      async () => {
        await seedReadThisWeek({ trackedEvents: ["job_change", "funding"] });
        await loseFundingSearch();
        await settled(JOB_CHANGE);
        await saveWhileModelIsDown({ trackedEvents: ["job_change", "decision_maker", "funding"] });
        await planMissingEvents();
        await settled({ trackedEvents: ["decision_maker", "funding"] });
        await settled({ trackedEvents: ["job_change", "decision_maker", "funding"] });
        pass(time.ONE_HOUR);
        await tick();
      },
      ["model:event_plan", "people"],
    ],
  ])("makes up for a plan that %s", async (_case, change, expected) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await change();

    expect(paidKinds()).toEqual(expected);
    await expectSearchesToMatch();
    const funding = (await liveSubscriptions()).filter(({ query }) => query.source === "web");
    expect(funding.length > 0).toBe((await stored()).trackedEvents?.includes("funding"));
  });

  it.each<[string, Partial<ProductData>]>([
    ["chosen first", { trackedEvents: undefined }],
    ["chosen later", { trackedEvents: ["job_change", "funding"] }],
  ])("plans every signal without a search together with a new one, %s", async (_case, seed) => {
    await seedProduct(seed);

    await settledWithTick({ trackedEvents: ["job_change", "decision_maker", "funding"] });
    await planMissingEvents();
    await tick();

    expect(paidKinds()).toEqual(["model:event_plan", "people", "people", "search:web"]);
  });

  it("pays once for a plan without news although settling what was owed fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedProduct(OFF);
    paid.foundNews.length = 0;
    paid.onModelCall = async () =>
      failNextObjectCall({ action: "replace", name: `engine:owed-events:${productId}` });

    await settled(FUNDING);

    expect(paidKinds()).toEqual(["model:event_plan"]);
  });

  it("pays only for a signal that is new when another one comes back", async () => {
    await seedReadThisWeek(JOB_CHANGE);
    await settledWithTick(OFF);

    await settledWithTick({ trackedEvents: ["job_change", "decision_maker"] });

    expect(paidKinds()).toEqual(["model:event_plan", "people"]);
    expect(paid.inputs("people")).toEqual([
      expect.objectContaining({ seniority: expect.any(Array) }),
    ]);
    await expectSearchesToMatch();
  });
});

describe("jobs that judge during a wait (integration)", () => {
  const RIVAL_STAFF = "Account Executive at rival.example";
  const TWIN_STAFF = "Account Executive at twin.example";
  const FREELANCER = "Freelancer in Porto";
  const MORE_KEYWORDS = { keywords: ["late invoices", "unpaid invoices"] };

  async function redditSearch() {
    const found = (await liveSubscriptions()).find(({ query }) => query.source === "reddit");
    assert.ok(found !== undefined);
    return found.query;
  }

  async function postArrives(authorHeadline: string): Promise<string> {
    const externalId = randomUUID();
    const post = newSignal(externalId, { authorHeadline });
    await storeSignals(await redditSearch(), [post], new Date());

    return externalId;
  }

  async function gradeOf(externalId: string) {
    const { filterReason, gradedAt } = await prisma.signalGrade.findFirstOrThrow({
      where: { productId, signal: { externalId } },
    });
    return { filterReason, gradedAt };
  }

  function timesPaidFor(requests: readonly GraderRequest[], externalId: string): number {
    return requests.flatMap(askedTexts).filter((text) => text.includes(externalId)).length;
  }

  async function editFor(minutes: number): Promise<void> {
    for (let minute = 1; minute <= minutes; minute += 1) {
      await save({ tone: minute % 2 === 0 ? "direct" : "professional" });
      await queue.runFor(time.ONE_MINUTE);
    }
  }

  async function openWait(): Promise<string | null> {
    return readClaim(`engine:targeting-session:${productId}`);
  }

  async function settled(changes: UpdateProductBody): Promise<void> {
    await save(changes);
    await queue.runFor(time.ONE_HOUR);
  }

  async function editJustAfterWait(changes: UpdateProductBody): Promise<void> {
    const first = await openWait();
    expect(first).not.toBeNull();

    while ((await openWait()) === first) {
      await queue.runFor(time.ONE_SECOND);
    }

    await save(changes);
    await expect(openWait()).resolves.not.toBeNull();
  }

  async function editIntoNextWait(changes: UpdateProductBody): Promise<void> {
    await editFor(9);
    await queue.runFor(time.ONE_MINUTE - time.TEN_SECONDS);
    await editJustAfterWait(changes);
  }

  type Judged = [
    title: string,
    seed: Partial<ProductData>,
    before: () => Promise<void>,
    headline: string,
    after: () => Promise<void>,
    reason: string | null,
  ];

  it.each<Judged>([
    [
      "turns down staff of a competitor added long before, without a wait",
      {},
      async () => {
        await track({ add_competitors: ["twin.example"] });
        await queue.runFor(time.ONE_HOUR);
      },
      TWIN_STAFF,
      async () => queue.runFor(time.ONE_HOUR),
      "competitor_employee",
    ],
    [
      "turns down staff of a competitor the assistant added in the same minute",
      {},
      async () => {
        await save(MORE_KEYWORDS);
        await track({ add_competitors: ["twin.example"] });
      },
      TWIN_STAFF,
      async () => queue.runFor(time.ONE_HOUR),
      "competitor_employee",
    ],
    [
      "turns down staff of a competitor the assistant added long before",
      {},
      async () => {
        await settled(MORE_KEYWORDS);
        await track({ add_competitors: ["twin.example"] });
        await queue.runFor(time.ONE_DAY);
        await save({ keywords: ["late invoices"] });
      },
      TWIN_STAFF,
      async () => queue.runFor(time.ONE_HOUR),
      "competitor_employee",
    ],
    [
      "keeps staff of a competitor the assistant removed long before",
      {},
      async () => {
        await settled(MORE_KEYWORDS);
        await track({ remove_competitors: ["rival.example"] });
        await queue.runFor(time.ONE_DAY);
        await save({ keywords: ["late invoices"] });
      },
      RIVAL_STAFF,
      async () => queue.runFor(time.ONE_HOUR),
      null,
    ],
    [
      "turns down a word to skip that was added long before, with no targets chosen",
      { targetTitles: [] },
      async () => {
        await settled(MORE_KEYWORDS);
        await settled({ exclusions: ["freelancer"] });
        await save({ keywords: ["late invoices"] });
      },
      FREELANCER,
      async () => queue.runFor(time.ONE_HOUR),
      "excluded_word",
    ],
    [
      "keeps a word to skip that was removed long before, with no targets chosen",
      { exclusions: ["freelancer"], targetTitles: [] },
      async () => {
        await settled(MORE_KEYWORDS);
        await settled({ exclusions: [] });
        await save({ keywords: ["late invoices"] });
      },
      FREELANCER,
      async () => queue.runFor(time.ONE_HOUR),
      null,
    ],
    [
      "turns down a word to skip that is added and kept",
      {},
      async () => save({ exclusions: ["freelancer"] }),
      FREELANCER,
      async () => queue.runFor(time.ONE_HOUR),
      "excluded_word",
    ],
    [
      "keeps a word to skip that passes by",
      {},
      async () => save({ exclusions: ["freelancer"] }),
      FREELANCER,
      async () => settled({ exclusions: [] }),
      null,
    ],
    [
      "keeps a word to skip that passes by just after the wait of the post",
      {},
      async () => save(MORE_KEYWORDS),
      FREELANCER,
      async () => {
        await editJustAfterWait({ exclusions: ["freelancer"] });
        await queue.runFor(time.ONE_MINUTE);
        await settled({ exclusions: [] });
      },
      null,
    ],
  ])(
    "%s, and pays for a post at most once",
    async (_title, seed, before, headline, after, reason) => {
      await seedWatched(seed);
      await before();
      const requests = answerGrades();

      const externalId = await postArrives(headline);
      await queue.runFor(time.TEN_SECONDS);
      await after();

      await expect(gradeOf(externalId)).resolves.toEqual({
        filterReason: reason,
        gradedAt: expect.any(Date),
      });
      expect(timesPaidFor(requests, externalId)).toBe(reason === null ? 1 : 0);
      await expect(prisma.lead.count({ where: { productId } })).resolves.toBe(
        reason === null ? 1 : 0,
      );
    },
  );

  it("grades a post once, soon after twenty minutes, by what is stored then, for someone who keeps editing", async () => {
    await seedWatched();
    await save({ exclusions: ["freelancer"] });
    const startedAt = Date.now();
    const requests = answerGrades();
    const [wanted, skipped] = [await postArrives(FREELANCER), await postArrives("Bookkeeper")];

    await editIntoNextWait(MORE_KEYWORDS);
    await editIntoNextWait({ exclusions: ["bookkeeper"] });
    expect(queue.count("signals.grade")).toBeLessThan((2 * LONGEST_HOLD_MS) / time.ONE_MINUTE);
    expect(requests).toEqual([]);
    await editFor(10);

    const grades = [await gradeOf(wanted), await gradeOf(skipped)];
    expect(grades.map(({ filterReason }) => filterReason)).toEqual([null, "excluded_word"]);

    for (const { gradedAt } of grades) {
      assert.ok(gradedAt !== null);
      expect(gradedAt.getTime() - startedAt).toBeGreaterThanOrEqual(LONGEST_HOLD_MS);
      expect(gradedAt.getTime() - startedAt).toBeLessThan(LONGEST_HOLD_MS + time.THREE_MINUTES);
    }

    await queue.runFor(time.ONE_HOUR);
    expect([wanted, skipped].map((id) => timesPaidFor(requests, id))).toEqual([1, 0]);
    expect(queue.jobs()).toEqual([]);
  });

  it("holds a post back also when a change is stored while its job loads the product", async () => {
    await seedWatched();
    const requests = answerGrades();
    const externalId = await postArrives(FREELANCER);
    const findById = repositories.product.findById.bind(repositories.product);
    vi.spyOn(repositories.product, "findById").mockImplementationOnce(async (id) => {
      await save({ exclusions: ["freelancer"] });
      return findById(id);
    });

    await queue.deliverNext();
    expect(queue.count("signals.grade")).toBe(1);
    await settled({ exclusions: [] });

    await expect(gradeOf(externalId)).resolves.toMatchObject({ filterReason: null });
    expect(timesPaidFor(requests, externalId)).toBe(1);
  });

  it("pays nothing for a post whose product is deleted while its job starts", async () => {
    await seedWatched();
    const requests = answerGrades();
    await postArrives("Bookkeeper");
    const findById = repositories.product.findById.bind(repositories.product);
    vi.spyOn(repositories.product, "findById").mockImplementationOnce(async (id) => {
      await prisma.product.delete({ where: { id } });
      return findById(id);
    });

    await queue.runFor(time.ONE_HOUR);

    expect(queue.count("signals.grade")).toBe(1);
    expect(requests).toEqual([]);
    expect(queue.jobs()).toEqual([]);
  });

  it("grades a post once the wait has expired when its message is lost", async () => {
    await seedWatched();
    await save({ exclusions: ["freelancer"] });
    const startedAt = Date.now();
    queue.lose("targeting.settle");
    const requests = answerGrades();
    const externalId = await postArrives(FREELANCER);

    await queue.runFor(SESSION_EXPIRES_MS - time.ONE_SECOND);
    await expect(gradeOf(externalId)).resolves.toEqual({ filterReason: null, gradedAt: null });
    await queue.runFor(time.ONE_MINUTE);

    const { filterReason, gradedAt } = await gradeOf(externalId);
    assert.ok(gradedAt !== null);
    expect(filterReason).toBe("excluded_word");
    expect(gradedAt.getTime() - startedAt).toBeLessThan(SESSION_EXPIRES_MS + time.ONE_MINUTE);
    expect(queue.count("signals.grade")).toBeLessThan(SESSION_EXPIRES_MS / time.THIRTY_SECONDS);
    expect(requests).toEqual([]);
    expect(queue.jobs()).toEqual([]);
  });

  it("pays once for a post whose waiting message is delivered twice at the same moment", async () => {
    await seedWatched();
    await save(MORE_KEYWORDS);
    const requests = answerGrades();
    const externalId = await postArrives("Bookkeeper");
    await queue.deliverNext();
    const [waiting] = queue.jobs().filter(({ type }) => type === "signals.grade");
    assert.ok(waiting !== undefined);
    queue.lose("signals.grade");
    await queue.runFor(time.TEN_MINUTES);
    expect(requests).toEqual([]);

    await consumeEngineBatch(
      batchOf(delivery(randomUUID(), waiting), delivery(randomUUID(), waiting)),
    );
    await queue.runFor(time.ONE_HOUR);

    expect(timesPaidFor(requests, externalId)).toBe(1);
    await expect(prisma.lead.count({ where: { productId } })).resolves.toBe(1);
    expect(queue.jobs()).toEqual([]);
  });

  it("does not hold a post up while the setup is open, also when a wait is left", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedLead(await seedWatched());
    await save(MORE_KEYWORDS);
    await openSetupAgain();
    await expect(openWait()).resolves.not.toBeNull();
    const requests = answerGrades();

    const externalId = await postArrives("Bookkeeper");
    await queue.runFor(time.ONE_SECOND);

    expect(timesPaidFor(requests, externalId)).toBe(1);
  });

  it("lets go of a post when the plan ends during the wait, and pays nothing", async () => {
    await seedWatched();
    await save(MORE_KEYWORDS);
    const requests = answerGrades();
    const externalId = await postArrives("Bookkeeper");
    await queue.deliverNext();
    await endPlan(organization);

    await queue.runFor(time.ONE_HOUR);

    expect(requests).toEqual([]);
    await expect(
      prisma.signalGrade.findFirst({ where: { productId, signal: { externalId } } }),
    ).resolves.toMatchObject({ gradedAt: null, queuedAt: null });
  });

  const enrich = (leadId: string): EngineMessage => ({ type: "lead.enrich", leadId });
  const relearn = (leadId: string): EngineMessage => ({ type: "rejection.changed", leadId });
  const extend = (queryId: string): EngineMessage => ({
    type: "searches.extend",
    productId,
    campaignId: productId,
    round: 3,
    queryIds: [queryId],
  });

  it("logs a job that is held as waiting", async () => {
    await seedWatched();
    const { id: leadId } = await seedLead(await stored());
    await save(MORE_KEYWORDS);
    sentJobs.push(enrich(leadId), relearn(leadId), extend(randomUUID()));
    await postArrives("Bookkeeper");

    const lines = await captureConsoleLines(async () => queue.runFor(time.TEN_SECONDS));

    expect(loggedLines(lines, "job").map(({ outcome, type }) => ({ outcome, type }))).toEqual(
      ["lead.enrich", "rejection.changed", "searches.extend", "signals.grade"].map((type) => ({
        outcome: "waiting",
        type,
      })),
    );
  });

  it.each<[string, Array<[afterMs: number, changes: UpdateProductBody]>]>([
    ["nobody edits again", []],
    [
      "somebody makes the wait longer",
      [[QUIET_MS - time.TEN_SECONDS, { exclusions: ["freelancer", "agencies"] }]],
    ],
    ["the next wait starts just after it", [[QUIET_MS + time.TEN_SECONDS, MORE_KEYWORDS]]],
  ])(
    "replaces a search in the last round, once the posts held with it are graded, when %s",
    async (_case, edits) => {
      await seedWatched();
      const { id: queryId } = await redditSearch();
      await prisma.signalQuery.update({ where: { id: queryId }, data: { lastRunAt: new Date() } });
      await save({ exclusions: ["freelancer"] });
      sentJobs.push(extend(queryId));
      const externalId = await postArrives(FREELANCER);

      for (const [afterMs, changes] of edits) {
        await queue.runFor(afterMs);
        await save(changes);
      }

      await queue.runFor(time.ONE_HOUR);

      const { filterReason, gradedAt } = await gradeOf(externalId);
      const round = queue.ran.findLast(({ type }) => type === "searches.extend");
      assert.ok(gradedAt !== null && round !== undefined);
      expect(filterReason).toBe("excluded_word");
      expect(round.ranAt - gradedAt.getTime()).toBeGreaterThan(ROUND_PAUSE_MS - time.TEN_SECONDS);
      expect(paid.count("model:search_plan")).toBe(1);
      expect((await liveSubscriptions()).map((live) => live.queryId)).not.toContain(queryId);
      expect(queue.jobs()).toEqual([]);
    },
  );

  it("does not raise a lowered score for a location that passes by just after the wait", async () => {
    await seedWatched({ targetLocations: ["Portugal"] });
    const leadId = await seedLikeRejected(78);
    await save(MORE_KEYWORDS);
    sentJobs.push(relearn(leadId));

    await editJustAfterWait({ targetLocations: ["Germany"] });
    await queue.runFor(time.ONE_MINUTE);
    await settled({ targetLocations: ["Portugal"] });

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ topScore: 78 });
  });

  async function seedLikeRejected(score: number): Promise<string> {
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
        filterReason: score === 78 ? "like_rejected" : null,
        fit: 80,
        gradedAt: new Date(),
        intent: 90,
        score,
      },
    });

    return leadId;
  }

  it.each<[string, string[], string[], (leadId: string) => EngineMessage, string[], number]>([
    ["keeps the score of a lead looked up", ["Germany"], ["Portugal"], enrich, ["Germany"], 86],
    [
      "keeps the score of a lead looked up",
      ["Portugal"],
      ["Portugal", "Germany"],
      enrich,
      ["Portugal", "Germany"],
      86,
    ],
    [
      "keeps a lowered score when a rejection changes",
      ["Portugal"],
      ["Germany"],
      relearn,
      ["Portugal"],
      78,
    ],
    [
      "raises a lowered score when a rejection changes",
      ["Portugal"],
      ["Portugal", "Germany"],
      relearn,
      ["Portugal", "Germany"],
      86,
    ],
  ])(
    "%s while the locations go from %j to %j",
    async (_case, chosen, passing, job, kept, score) => {
      await seedWatched({ targetLocations: chosen });
      const leadId = await seedLikeRejected(job("").type === "rejection.changed" ? 78 : 86);

      await save({ targetLocations: passing });
      sentJobs.push(job(leadId));
      await queue.deliverNext();
      expect(queue.ran).toHaveLength(1);
      await settled({ targetLocations: kept });

      await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ topScore: score });
    },
  );

  it.each<[string, UpdateProductBody, string]>([
    [
      "hides a lead that does not fit a location that is added and kept",
      { tone: "direct" },
      "hidden",
    ],
    ["keeps a lead that does not fit a location that passes by", { targetLocations: [] }, "ready"],
  ])("%s", async (_case, next, status) => {
    await seedWatched();
    const { id: leadId } = await seedLead(await stored(), {
      person: { enrichedAt: new Date(), location: "Berlin, Germany" },
    });

    await save({ targetLocations: ["Portugal"] });
    sentJobs.push(enrich(leadId));
    await queue.deliverNext();
    expect(queue.count("lead.enrich")).toBe(1);
    await settled(next);

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ status });
  });

  async function lookUpAfterLongestHold(leadId: string, passing: UpdateProductBody): Promise<void> {
    await save(MORE_KEYWORDS);
    sentJobs.push(enrich(leadId));
    await editIntoNextWait({ keywords: ["late invoices"] });
    await editIntoNextWait(passing);
    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ status: "new" });
    await queue.runFor(time.ONE_MINUTE);
  }

  it("does not lose a lead that has waited long enough to a location that passes by then", async () => {
    await seedWatched({ targetLocations: ["Germany"] });
    const { id: leadId } = await seedLead(await stored(), {
      person: { enrichedAt: new Date(), location: "Berlin, Germany" },
    });

    await lookUpAfterLongestHold(leadId, { targetLocations: ["Portugal"] });
    await settled({ targetLocations: ["Germany"] });

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ status: "ready" });
  });

  it("waits for the facts of a company also while no target is chosen for a moment", async () => {
    await seedWatched();
    const { id: companyId } = await repositories.company.findOrCreate({ domain: "orbit.example" });
    const { id: leadId } = await seedLead(await stored(), {
      person: { company: "Orbit", companyId, enrichedAt: new Date() },
    });
    await claimOnce(`engine:company:${companyId}`, time.ONE_DAY);

    await lookUpAfterLongestHold(leadId, { targetTitles: [] });

    await expect(repositories.lead.findById(leadId)).resolves.toMatchObject({ status: "new" });
    expect(queue.jobs()).toContainEqual(
      expect.objectContaining({ type: "lead.enrich", companyWaits: 1, leadId }),
    );
  });

  const headlines = { freelancer: FREELANCER, rival: RIVAL_STAFF, twin: TWIN_STAFF };
  const judgedStep = fc.oneof(
    fc.record({
      type: fc.constant("save" as const),
      changes: fc.oneof(
        fc.record({ exclusions: fc.subarray(["freelancer", "agencies"]) }),
        fc.record({
          keywords: fc.subarray(["late invoices", "unpaid invoices"], { minLength: 1 }),
        }),
        fc.record({ competitors: fc.subarray([rival, twin]) }),
      ),
    }),
    fc.record({
      type: fc.constant("track" as const),
      change: fc.constantFrom<TrackedChange>("add_competitors", "remove_competitors"),
      website: fc.constantFrom("rival.example", "twin.example"),
    }),
    fc.record({
      type: fc.constant("post" as const),
      author: fc.constantFrom("freelancer" as const, "rival" as const, "twin" as const),
    }),
    fc.record({
      type: fc.constant("wait" as const),
      ms: fc.constantFrom<number>(
        time.TEN_SECONDS,
        time.ONE_MINUTE,
        QUIET_MS + time.TEN_SECONDS,
        time.THREE_MINUTES,
      ),
    }),
  );

  interface ArrivedPost {
    author: keyof typeof headlines;
    heldSince: string | null;
  }

  function reasonFor(author: ArrivedPost["author"], { competitors, exclusions }: CampaignProduct) {
    if (author === "freelancer") {
      return exclusions.includes("freelancer") ? "excluded_word" : null;
    }

    return competitors.some(({ domain }) => domain === `${author}.example`)
      ? "competitor_employee"
      : null;
  }

  it("judges every post once, by what is stored then, and in a wait only after the longest hold", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(judgedStep, { minLength: 6, maxLength: 14 }),
        fc.constantFrom<string[]>([], ["Studio owner"]),
        async (steps, targetTitles) => {
          await resetEngine();
          organization = await seedPaidOrganization();
          queue = new EngineQueue();
          await seedWatched({ targetTitles, trackedEvents: [] });
          const requests = answerGrades();
          const waiting = new Map<string, ArrivedPost>();

          for (const next of [...steps, { type: "wait" as const, ms: time.ONE_HOUR }]) {
            if (next.type === "save") {
              await save(next.changes);
            } else if (next.type === "track") {
              await track({ [next.change]: [next.website] });
            } else if (next.type === "post") {
              const { author } = next;
              waiting.set(await postArrives(headlines[author]), { author, heldSince: null });
            } else {
              await queue.runFor(next.ms);
            }

            const wait = await openWait();

            for (const [externalId, { author, heldSince }] of waiting) {
              const { filterReason, gradedAt } = await gradeOf(externalId);
              const firstWait = heldSince ?? wait;

              if (gradedAt === null) {
                waiting.set(externalId, { author, heldSince: firstWait });
              } else {
                const reason = reasonFor(author, await stored());
                expect({ author, filterReason }).toEqual({ author, filterReason: reason });
                expect(
                  wait === null ||
                    firstWait === null ||
                    gradedAt.getTime() - Date.parse(firstWait) >= LONGEST_HOLD_MS,
                ).toBe(true);
                expect(timesPaidFor(requests, externalId)).toBe(reason === null ? 1 : 0);
                waiting.delete(externalId);
              }
            }
          }

          expect([...waiting]).toEqual([]);
          expect(queue.jobs()).toEqual([]);
        },
      ),
      { numRuns: 10 },
    );
  }, 120_000);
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
      expect(paid.count("search:linkedin")).toBe(CALLS_PER_EMPTY_SEARCH);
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
    expect(paid.count("search:linkedin")).toBe(CALLS_PER_EMPTY_SEARCH);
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

  it.each([
    { given: "is sent again", isSentAgain: true, runsWanted: 1 },
    { given: "is given up", isSentAgain: false, runsWanted: 0 },
  ])(
    "pays only for what is stored when a save is refused for a change made meanwhile and $given",
    async ({ isSentAgain, runsWanted }) => {
      const { version } = await seedWatched();
      whileNextCampaignIsChanged(async () =>
        repositories.product.update(productId, { industry: "Software" }),
      );

      const refused = await send(ADDED, "owner", version);
      expect(refused.status).toBe(httpStatus.PRECONDITION_FAILED);
      pass(time.ONE_SECOND);

      if (isSentAgain) {
        const { version: latest } = await stored();
        expect((await send(ADDED, "owner", latest)).status).toBe(httpStatus.OK);
      }

      await queue.runFor(time.THIRTY_MINUTES);
      expect(runs()).toMatchObject({ apply: runsWanted, events: 0 });
      expect(paid.count("search:linkedin")).toBe(runsWanted * CALLS_PER_EMPTY_SEARCH);
      await expectSearchesToMatch();
    },
  );

  it("applies a change that is stored only after the wait it started has ended", async () => {
    await seedWatched();
    whileNextCampaignIsChanged(() => queue.runFor(QUIET_MS));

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
    expect(paid.count("search:linkedin")).toBe(CALLS_PER_EMPTY_SEARCH);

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
    await tick();

    expect(queue.count("targeting.settle")).toBeGreaterThan(1);
    expect(paid.count("model:event_plan")).toBe(1);
    expect(paid.count("people")).toBe(1);
    expect(paid.count("search:linkedin")).toBe(2 * CALLS_PER_EMPTY_SEARCH);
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
    expect(paid.count("search:linkedin")).toBe(CALLS_PER_EMPTY_SEARCH);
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

  it("leaves the campaign alone when a refused save only changed the offer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const before = await seedProduct({ offer: "Chases invoices" });

    failNextSend(new Error("Queue is down"));
    const refused = await send({ offer: "Chases late invoices" });

    expect(refused.status).toBe(httpStatus.INTERNAL_SERVER_ERROR);
    const { offer, rows } = await stored();
    expect(offer).toBe(before.offer);
    expect(rows.product.version).toBeGreaterThan(before.rows.product.version);
    expect(rows.campaign).toEqual(before.rows.campaign);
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
      rows: expect.anything(),
      version: expect.any(Number),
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
  async function seedApplied(data: Partial<ProductData> = {}): Promise<void> {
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
    expect((await wantedAndLive(await stored())).live.competitors).toHaveLength(2);

    await save({ competitors: [] });
    await queue.runFor(time.TEN_MINUTES);

    expect((await wantedAndLive(await stored())).live.competitors).toEqual([]);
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
    expect((await wantedAndLive(await stored())).live.competitors).toEqual([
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
    expect(paid.count("search:linkedin")).toBe(CALLS_PER_EMPTY_SEARCH);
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

  const NEW_SIGNAL = {
    targetTitles: ["Bookkeeper"],
    trackedEvents: ["job_change", "job_opening"],
  } satisfies UpdateProductBody;

  async function seedSignals(...trackedEvents: BuyingEvent[]): Promise<void> {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await seedWatched({ competitors: [], keywords: [], trackedEvents });
    pass(time.ONE_MINUTE);
  }

  async function resumeInBatches(): Promise<void> {
    await resumePaidWork(organization.organizationId);
    await queue.deliverTogether();
    await queue.deliverTogether();
    await queue.runFor(time.THIRTY_MINUTES);
  }

  it.each<[string, () => Promise<void>]>([
    [
      "while the setup is open again",
      async () => {
        await openSetupAgain();
        await save(NEW_SIGNAL);
      },
    ],
    [
      "just before the queue refuses them and the setup opens again",
      async () => {
        await save(NEW_SIGNAL);
        await openSetupAgain();
      },
    ],
    [
      "without a plan, which is paid again within the wait",
      async () => {
        await endPlan(organization);
        await save(NEW_SIGNAL);
        await startPlan();
      },
    ],
  ])("plans the signals once when targets and a signal change %s", async (_case, change) => {
    await seedSignals("job_change");

    await change();
    await resumeInBatches();

    expect(paid.count("model:event_plan")).toBe(1);
    await expectSearchesToMatch();
  });

  it("plans a signal chosen without a plan although only another one changes in the wait", async () => {
    await seedSignals("job_change");
    await endPlan(organization);
    await save({ trackedEvents: ["job_change", "decision_maker"] });
    await queue.runFor(time.TEN_MINUTES);
    await save({ trackedEvents: ["decision_maker"] });
    await startPlan();

    await resumeInBatches();

    expect(paid.count("model:event_plan")).toBe(1);
    await expectSearchesToMatch();
  });

  it("pays once for a plan that finds no funding news", async () => {
    await seedSignals("job_change", "funding");
    paid.foundNews.length = 0;
    await endPlan(organization);
    await save({ targetTitles: ["Bookkeeper"] });
    await startPlan();

    await resumeInBatches();

    expect(paid.count("model:event_plan")).toBe(1);
    await expectSearchesToMatch();
  });

  it("plans the signals once at the end of a first setup", async () => {
    await seedProduct({ onboardingStep: "payment" });

    await resumeInBatches();

    await expect(stored()).resolves.toMatchObject({ onboardingStep: null, status: "ready" });
    expect(paid.count("model:event_plan")).toBe(1);
    await expectSearchesToMatch();
  });

  it.each<[string, () => Promise<unknown> | void]>([
    [
      "another run settles the changes",
      async () => claimOnce(`engine:settle-targeting:${productId}`, time.FIVE_MINUTES),
    ],
    [
      "the settled targeting cannot be read",
      () => failNextObjectCall({ action: "read", name: `engine:targeting-applied:${productId}` }),
    ],
    ["the queue refuses the work", () => failNextSend(new Error("Queue is down"))],
  ])("still sends a plan of the signals when %s", async (_case, fail) => {
    await seedSignals("job_change");
    await endPlan(organization);
    await save(NEW_SIGNAL);
    await startPlan();

    await fail();
    await resumePaidWork(organization.organizationId);

    expect(queue.jobs()).toContainEqual({ type: "events.plan", productId, campaignId: productId });
    await queue.runFor(time.THIRTY_MINUTES);
    await expectSearchesToMatch();
  });

  it("leaves the signals to the next morning when the settled work fails for good", async () => {
    await seedSignals("job_change");
    await endPlan(organization);
    await save(NEW_SIGNAL);
    await startPlan();
    vi.spyOn(repositories.productQuery, "wantAgain").mockRejectedValue(new Error("D1 is down"));

    await resumeInBatches();
    expect(queue.jobs()).toEqual([]);
    expect(paid.count("model:event_plan")).toBe(0);

    await planMissingEvents();
    await queue.runFor(time.ONE_MINUTE);
    expect(paid.count("model:event_plan")).toBe(1);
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
    expect((await wantedAndLive(await stored())).live.people).toEqual([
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
    pass(1);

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
