import { prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import assert from "node:assert/strict";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { findCampaignProduct } from "../../src/engine/campaign-product.js";
import { engineConstants } from "../../src/engine/constants.js";
import { consumeEngineBatch } from "../../src/engine/consumer.js";
import { SIGNALS_PER_CALL } from "../../src/engine/grading/constants.js";
import { gradeSignals } from "../../src/engine/grading/grader.js";
import type { EngineMessage } from "../../src/engine/messages.js";
import { previewConstants } from "../../src/engine/preview/constants.js";
import {
  BudgetRefusedError,
  inRunOfLead,
  inUnpaidRun,
  reserveCost,
} from "../../src/engine/preview/unpaid-run.js";
import { profileConstants } from "../../src/engine/profile/constants.js";
import { storeSignals } from "../../src/engine/signals.js";
import { adapter as linkedInAdapter } from "../../src/engine/sources/linkedin.js";
import { redditSource } from "../../src/engine/sources/reddit.js";
import { subscribeProduct } from "../../src/engine/subscriptions.js";
import { collectUsage, usageRecorder } from "../../src/engine/usage.js";
import { runActor } from "../../src/engine/vendors/apify.js";
import { contextDevClient } from "../../src/engine/vendors/context-dev.js";
import { completeStructured } from "../../src/engine/vendors/openrouter.js";
import { searchTweets } from "../../src/engine/vendors/socialdata.js";
import { tregClient } from "../../src/engine/vendors/treg.js";
import { storedProduct } from "../helpers/campaign-product.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import { captureConsoleLines, loggedLines } from "../helpers/console-lines.js";
import { batchOf, delivery, outcomes } from "../helpers/engine-batch.js";
import { seedLead } from "../helpers/engine-leads.js";
import { newSignal, phraseQuery, resetEngine } from "../helpers/engine-source.js";
import { installFetchRoutes, routeAddress } from "../helpers/fetch-routes.js";
import { answerGrades, askedTexts } from "../helpers/grader.js";
import { queueIsFull } from "../helpers/linkedin-answers.js";
import { costRows, previewTimes, seedUnpaid } from "../helpers/preview.js";
import { redditPost } from "../helpers/reddit-answers.js";
import { signalQuery } from "../helpers/signal-query.js";
import { NO_TARGETS } from "../helpers/targets.js";
import { TregMemory } from "../helpers/treg-memory.js";

const { mockReportError, mockReportMessage } = vi.hoisted(() => {
  process.env.CONTEXT_DEV_API_KEY = "context-test-key";
  process.env.OPENROUTER_API_KEY = "openrouter-test-key";
  process.env.SOCIALDATA_API_KEY = "socialdata-test-key";
  process.env.TREG_TOKEN = "treg-test-key";
  process.env.APIFY_TOKEN = "apify-test-key";

  return { mockReportError: vi.fn(), mockReportMessage: vi.fn() };
});

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

const { dayBudgetMicros, profileRequest, runCapMicros } = previewConstants;
const ANY = z.unknown();
const requests: Request[] = [];

function answerAll(answer: () => Response): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      requests.push(new Request(input, init));
      return answer();
    }),
  );
}

async function openPreview() {
  const { id: productId } = await seedUnpaid({ previewEndsAt: previewTimes.searching() });
  return { kind: "preview", productId, since: previewConstants.countedSince } as const;
}

type Call = () => Promise<unknown>;

const recordUsage = usageRecorder({});
const calls = {
  context_dev: async () =>
    contextDevClient(recordUsage).request({
      operation: "scrape",
      highestCredits: 4,
      method: "POST",
      path: "/web/scrape",
      schema: ANY,
    }),
  collected: async () =>
    contextDevClient(collectUsage("context_dev", "scrape").record).request({
      operation: "scrape",
      highestCredits: 4,
      method: "POST",
      path: "/web/scrape",
      schema: ANY,
    }),
  openrouter: async () =>
    completeStructured(
      {
        operation: "grade",
        model: engineConstants.graderModel,
        name: "answer",
        schema: z.object({ ok: z.boolean() }),
        messages: [{ role: "user", content: "é".repeat(1000) }],
        maxTokens: 1000,
      },
      recordUsage,
    ),
  socialdata: async () =>
    searchTweets({ query: "rival", cursor: null, tweetSchema: ANY }, recordUsage),
  treg: async () =>
    tregClient({ id: "query-1", nextRunAt: new Date(0) }, recordUsage).request({
      endpoint: "posts",
      method: "GET",
      params: {},
      maxCostUsd: 0.005,
      item: 1,
      schema: ANY,
    }),
  apify: async () =>
    runActor({ actor: "posts", input: {}, maxCostUsd: 0.06, itemSchema: ANY }, recordUsage),
} satisfies Record<string, Call>;

const completion = { choices: [{ message: { content: '{"ok":true}' } }] };

beforeEach(async () => {
  requests.length = 0;
  mockReportError.mockReset();
  mockReportMessage.mockReset();
  installFetchRoutes();
  await resetEngine();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("what an unpaid run spends, on D1 (integration)", () => {
  it.each<[keyof typeof calls, () => Response, number, number]>([
    ["context_dev", () => Response.json({}, { headers: { "X-Credits-Used": "1" } }), 1, 2000],
    ["collected", () => Response.json({}, { headers: { "X-Credits-Used": "1" } }), 1, 2000],
    [
      "openrouter",
      () => Response.json({ ...completion, usage: { cost: 0.0004, total_tokens: 700 } }),
      700,
      400,
    ],
    ["socialdata", () => Response.json({ tweets: [{}, {}, {}] }), 3, 600],
    ["treg", () => Response.json({}, { headers: { "X-Treg-Cost-Micro": "4000" } }), 1, 4000],
    ["apify", () => Response.json([{}, {}]), 2, 4000],
  ])("is the real cost once %s has said it", async (name, answer, units, costMicros) => {
    const run = await openPreview();
    const product = await findCampaignProduct(run.productId);
    assert.ok(product !== null);
    const { id: leadId } = await seedLead(product);
    answerAll(answer);

    await inUnpaidRun(run, async () => {
      await inRunOfLead(leadId, calls[name]);
    });

    await expect(costRows(run.productId)).resolves.toEqual([
      { costMicros, operation: expect.stringMatching(/^preview:/), units },
    ]);
    await expect(prisma.providerUsage.findMany()).resolves.toMatchObject([{ leadId }]);
  });

  it.each<[keyof typeof calls, string, () => Response, number]>([
    ["context_dev", "no credits", () => Response.json({}), 8000],
    [
      "context_dev",
      "a body that breaks off",
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              controller.error(new Error("connection lost"));
            },
          }),
        ),
      8000,
    ],
    ["openrouter", "no usage", () => Response.json(completion), 2100],
    [
      "openrouter",
      "nothing in time",
      () => {
        throw new DOMException("Timed out", "TimeoutError");
      },
      2100,
    ],
    [
      "openrouter",
      "a gateway error",
      () => Response.json({}, { status: httpStatus.BAD_GATEWAY }),
      2100,
    ],
    [
      "openrouter",
      "a usage without a cost",
      () => Response.json({ ...completion, usage: { total_tokens: 700 } }),
      2100,
    ],
    ["socialdata", "no list", () => Response.json({ posts: [] }), 10_000],
    [
      "socialdata",
      "an error",
      () => Response.json({}, { status: httpStatus.INTERNAL_SERVER_ERROR }),
      10_000,
    ],
    [
      "treg",
      "an error without a cost",
      () => Response.json({}, { status: httpStatus.INTERNAL_SERVER_ERROR }),
      5000,
    ],
    ["apify", "no list", () => Response.json({ items: [] }), 60_000],
    ["apify", "a failed run", () => Response.json({}, { status: httpStatus.BAD_REQUEST }), 60_000],
  ])("stays the highest cost when %s answers with %s", async (name, _what, answer, atLeast) => {
    const run = await openPreview();
    answerAll(answer);

    await inUnpaidRun(run, async () => {
      await Promise.allSettled([calls[name]()]);
    });

    const [row, ...others] = await costRows(run.productId);
    expect(others).toEqual([]);
    expect(row?.costMicros).toBeGreaterThanOrEqual(atLeast);
  });

  it.each([httpStatus.TOO_MANY_REQUESTS, httpStatus.BAD_REQUEST])(
    "is nothing for a model request refused with %i",
    async (status) => {
      const run = await openPreview();
      answerAll(() => Response.json({}, { status }));

      await inUnpaidRun(run, async () => {
        await expect(calls.openrouter()).rejects.toMatchObject({ status });
      });

      await expect(costRows(run.productId)).resolves.toEqual([
        { costMicros: 0, operation: "preview:grade", units: 0 },
      ]);
    },
  );

  it.each([
    () => Response.json({}, { status: httpStatus.PAYMENT_REQUIRED }),
    () => Response.json({ status: httpStatus.PAYMENT_REQUIRED }),
  ])("is nothing for a refused search on X", async (answer) => {
    const run = await openPreview();
    answerAll(answer);

    await inUnpaidRun(run, async () => {
      await expect(calls.socialdata()).rejects.toMatchObject({ code: "insufficient_balance" });
    });

    await expect(costRows(run.productId)).resolves.toEqual([
      { costMicros: 0, operation: "preview:twitter.search", units: 0 },
    ]);
  });

  it("is nothing for a full queue, also when it is replayed before the next key is asked", async () => {
    const run = await openPreview();
    const memory = new TregMemory();
    let answer = queueIsFull;
    routeAddress("https://treg.to/call/posts", async (request) =>
      memory.answerOnce(request, answer),
    );

    await inUnpaidRun(run, async () => {
      await expect(calls.treg()).rejects.toMatchObject({ status: httpStatus.TOO_MANY_REQUESTS });
      answer = () => Response.json({}, { headers: { "X-Treg-Cost-Micro": "4000" } });
      await expect(calls.treg()).resolves.toEqual({});
    });

    const rows = await costRows(run.productId);
    expect(rows.map(({ costMicros }) => costMicros).toSorted()).toEqual([0, 0, 4000]);
  });

  it("asks a cut off answer no second time", async () => {
    const run = await openPreview();
    answerAll(() =>
      Response.json({ choices: [{ finish_reason: "length", message: { content: "{}" } }] }),
    );

    await inUnpaidRun(run, async () => {
      await expect(
        completeStructured(
          {
            operation: "profile.plan",
            model: profileConstants.model,
            name: "answer",
            schema: ANY,
            messages: [{ role: "user", content: "a" }],
            maxTokens: profileConstants.planMaxTokens,
            maxTokensWhenCutOff: profileConstants.maxTokensWhenCutOff,
          },
          recordUsage,
        ),
      ).rejects.toMatchObject({ code: "invalid_response" });
    });

    const sent = await Promise.all(requests.map(async (request) => request.json()));
    expect(sent).toMatchObject([{ max_tokens: profileConstants.planMaxTokens }]);
  });

  it("gives grading room for its longest answer, and for 180 posts at once after the plan and the searches", async () => {
    const run = await openPreview();
    const product = await storedProduct(run.productId);
    const posts = Array.from({ length: SIGNALS_PER_CALL }, (_, index) => ({
      ...newSignal(`post-${String(index)}`, { text: "a".repeat(600) }),
      id: `signal-${String(index)}`,
      source: "reddit" as const,
    }));
    const planAndSearchesMicros = 134_000;
    answerAll(() => Response.json(completion));

    await inUnpaidRun(run, async () => {
      await expect(
        gradeSignals(
          {
            accepted: [],
            now: new Date(),
            product: { ...product, ...NO_TARGETS, competitors: [], exclusions: [], painPoints: [] },
            rejected: [],
            signals: posts,
            turnedDownFor: [],
          },
          { model: engineConstants.graderModel, recordUsage },
        ),
      ).resolves.toMatchObject({ failures: [{ code: "invalid_response" }] });
    });

    const sent = await Promise.all(requests.map(async (request) => request.json()));
    expect(sent).toMatchObject([{ max_tokens: 12_000 }]);
    const [reserved] = await costRows(run.productId);
    assert.ok(reserved !== undefined);
    const gradingMicros = (180 / SIGNALS_PER_CALL) * reserved.costMicros;
    expect(planAndSearchesMicros + gradingMicros).toBeLessThanOrEqual(runCapMicros);
  });

  it("leaves room for two more tries of the largest model request after one that failed", async () => {
    const run = await openPreview();
    answerAll(() => Response.json({}, { status: httpStatus.BAD_GATEWAY }));

    await inUnpaidRun(run, async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await expect(
          completeStructured(
            {
              operation: "profile.plan",
              model: profileConstants.model,
              name: "answer",
              schema: ANY,
              messages: [{ role: "user", content: "a".repeat(20_000) }],
              maxTokens: profileConstants.maxTokensWhenCutOff,
            },
            recordUsage,
          ),
        ).rejects.toMatchObject({ status: httpStatus.BAD_GATEWAY });
      }
    });

    const sent = await Promise.all(requests.map(async (request) => request.json()));
    expect(sent).toEqual(
      sent.map(() =>
        expect.objectContaining({
          max_tokens: profileRequest.maxTokens,
          reasoning: { effort: profileRequest.reasoningEffort },
        }),
      ),
    );
    expect(sent).toHaveLength(3);
  });

  it("lets a failed data request be tried again, as for an organization that pays", async () => {
    const run = await openPreview();
    answerAll(() => Response.json({}, { status: httpStatus.SERVICE_UNAVAILABLE }));

    await inUnpaidRun(run, async () => {
      await expect(calls.treg()).rejects.toMatchObject({ retryable: true });
    });
    await expect(calls.treg()).rejects.toMatchObject({ retryable: true });
  });

  it("records a paid model answer that does not say its cost at the most it can cost", async () => {
    const { productId } = await openPreview();
    answerAll(() => Response.json({ ...completion, usage: { total_tokens: 700 } }));

    await completeStructured(
      {
        operation: "grade",
        model: engineConstants.graderModel,
        name: "answer",
        schema: ANY,
        messages: [],
        maxTokens: 10,
      },
      usageRecorder({ productId }),
    );

    const promptTokens = 1000 + ((await requests[0]?.text())?.length ?? 0);
    const costMicros = Math.ceil(promptTokens * 0.3 + 10 * 1.2);
    await expect(costRows(productId)).resolves.toEqual([
      { costMicros, operation: "grade", units: 700 },
    ]);
  });

  it("asks a model only at a price it knows, and leaves a paid request as it was", async () => {
    const run = await openPreview();
    const ProviderSchema = z.object({ provider: z.record(z.string(), z.unknown()) });
    answerAll(() => Response.json({ ...completion, usage: { cost: 0, total_tokens: 1 } }));

    await inUnpaidRun(run, async () => {
      await calls.openrouter();
    });
    await calls.openrouter();

    const providers = await Promise.all(
      requests.map(async (request) => ProviderSchema.parse(await request.json()).provider),
    );
    expect(providers).toEqual([
      {
        max_price: { completion: expect.any(Number), prompt: expect.any(Number) },
        require_parameters: true,
      },
      { require_parameters: true },
    ]);
  });

  it("refuses a call without a known highest cost before anything is sent", async () => {
    const run = await openPreview();
    answerAll(() => Response.json({}));
    const unknown: Call[] = [
      async () =>
        contextDevClient(recordUsage).request({
          operation: "monitor",
          method: "POST",
          path: "/monitors",
          schema: ANY,
        }),
      async () =>
        completeStructured(
          {
            operation: "draft",
            model: "unknown/model",
            name: "answer",
            schema: ANY,
            messages: [],
            maxTokens: 10,
          },
          recordUsage,
        ),
    ];

    for (const call of unknown) {
      await inUnpaidRun(run, async () => {
        await expect(call()).rejects.toMatchObject({ reason: "unknown_cost" });
      });
    }

    expect(requests).toEqual([]);
    await expect(costRows(run.productId)).resolves.toEqual([]);
  });

  it("keeps the recent posts of a search when no money is left to read older ones", async () => {
    const run = await openPreview();
    await repositories.providerUsage.create({
      provider: "treg",
      operation: "preview:posts",
      units: 1,
      costMicros: runCapMicros - 8000,
      productId: run.productId,
    });
    const recent = { posts: [redditPost("recent", { title: "Late payers" })] };
    answerAll(() =>
      Response.json(
        { parsed: { success: true, data: recent } },
        { headers: { "X-Credits-Used": "1" } },
      ),
    );

    const answer = await inUnpaidRun(run, async () =>
      redditSource.adapter.poll(
        signalQuery({ spec: { type: "phrase", phrase: "late payers" } }),
        new Date(Date.now() - time.THIRTY_DAYS),
      ),
    );

    expect(answer).toMatchObject({ isPartial: true, signals: [{ externalId: "recent" }] });
    expect(requests).toHaveLength(1);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each([
    { asked: 2, outcome: "empty", room: 9000 },
    { asked: 1, outcome: "refused", room: 8999 },
  ])(
    "asks an empty LinkedIn search $asked times with $room micros left",
    async ({ asked, outcome, room }) => {
      const run = await openPreview();
      const spent = { costMicros: runCapMicros - room, operation: "preview:posts", units: 1 };
      await repositories.providerUsage.create({
        ...spent,
        provider: "treg",
        productId: run.productId,
        createdAt: new Date(Date.now() - time.ONE_MINUTE),
      });
      answerAll(() =>
        Response.json({ elements: [] }, { headers: { "X-Treg-Cost-Micro": "4000" } }),
      );
      const query = signalQuery({ spec: { type: "phrase", phrase: "late payers" } });

      const lines = await captureConsoleLines(async () => {
        await expect(
          inUnpaidRun(run, async () => linkedInAdapter.poll(query, new Date())),
        ).resolves.toMatchObject({ signals: [] });
      });

      expect(requests).toHaveLength(asked);
      expect(loggedLines(lines, "linkedin_search_asked_again")).toMatchObject([{ outcome }]);
      await expect(costRows(run.productId)).resolves.toEqual([
        spent,
        ...requests.map(() => ({
          costMicros: 4000,
          operation: "preview:harvestapi.linkedin.post.search",
          units: 1,
        })),
      ]);
    },
  );

  it("never passes fifty cents, however many calls run at once", async () => {
    const run = await openPreview();
    const reserve = async () =>
      reserveCost({ maxCostMicros: 80_000, operation: "posts", provider: "treg" });

    await inUnpaidRun(run, async () => {
      const reserved = await Promise.allSettled(Array.from({ length: 12 }, reserve));
      const refusals = reserved.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );

      expect(refusals).toHaveLength(6);
      expect(refusals).toEqual(refusals.map(() => expect.any(BudgetRefusedError)));
    });

    const spent = (await costRows(run.productId)).reduce((sum, row) => sum + row.costMicros, 0);
    expect(spent).toBeLessThanOrEqual(runCapMicros);
  });

  it("never passes fifteen dollars in a day over all previews", async () => {
    await repositories.providerUsage.create({
      provider: "treg",
      operation: "analysis:posts",
      units: 1,
      costMicros: dayBudgetMicros - 100_000,
      createdAt: new Date(Date.now() - previewConstants.budgetDayMs + 60_000),
    });
    const runs = await Promise.all(Array.from({ length: 5 }, openPreview));

    const reserved = await Promise.allSettled(
      runs.map(async (run) =>
        inUnpaidRun(run, async () => {
          await reserveCost({ maxCostMicros: 40_000, operation: "posts", provider: "treg" });
        }),
      ),
    );

    expect(reserved.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
  });
});

describe("a job the budget stops, on D1 (integration)", () => {
  type SpendingType = "profile.build" | "signals.grade";

  async function deliverSpending(
    productId: string,
    maxCostMicros: number | undefined,
    { attempts = 1, type = "signals.grade" }: { attempts?: number; type?: SpendingType } = {},
  ) {
    const spend = async () => async () => {
      await reserveCost({ maxCostMicros, operation: "posts", provider: "treg" });
    };
    const message: EngineMessage =
      type === "signals.grade"
        ? { type, productId, campaignId: productId, signalIds: ["s_1"] }
        : { type, productId };
    outcomes.clear();
    await consumeEngineBatch(batchOf(delivery("job", message, attempts)), {
      "profile.build": spend,
      "signals.grade": spend,
    });

    return outcomes.get("job");
  }

  it("waits a moment while other calls hold the rest, then gives up", async () => {
    const { productId } = await openPreview();
    await expect(deliverSpending(productId, runCapMicros)).resolves.toBe("acknowledged");

    await expect(deliverSpending(productId, 1)).resolves.toEqual({
      retryAfterSeconds: previewConstants.busyRetrySeconds,
    });
    expect(mockReportMessage).not.toHaveBeenCalled();

    const { busyTries: attempts } = previewConstants;
    await expect(deliverSpending(productId, 1, { attempts })).resolves.toBe("acknowledged");
    expect(mockReportMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps the grades it could pay for, and asks the other question once there is room", async () => {
    const { productId } = await openPreview();
    const product = await findCampaignProduct(productId);
    assert.ok(product !== null);
    const { query } = await subscribeProduct(phraseQuery(product, "late payers"));
    sentJobs.length = 0;
    await storeSignals(
      query,
      [
        newSignal("asks", { text: "asks" }),
        newSignal("reacts", { authorHeadline: "Runs a studio", kind: "engaging", text: "reacts" }),
      ],
      new Date(),
    );
    const [job] = sentJobs;
    const { id: held } = await prisma.providerUsage.create({
      data: {
        costMicros: runCapMicros - 30_000,
        operation: "preview:posts",
        productId,
        provider: "treg",
        units: 0,
      },
    });
    const asked = answerGrades();

    await consumeEngineBatch(batchOf(delivery("first", job)));

    expect(outcomes.get("first")).toEqual({
      retryAfterSeconds: previewConstants.busyRetrySeconds,
    });
    expect(asked).toHaveLength(1);
    await expect(
      prisma.signalGrade.findMany({ where: { gradedAt: { not: null } } }),
    ).resolves.toMatchObject([{ leadId: expect.any(String) }]);

    await prisma.providerUsage.update({ where: { id: held }, data: { costMicros: 0 } });
    await consumeEngineBatch(batchOf(delivery("again", job, 2)));

    expect(outcomes.get("again")).toBe("acknowledged");
    expect(asked.map(askedTexts).toSorted()).toEqual([["asks"], ["reacts"]]);
    await expect(prisma.signalGrade.count({ where: { gradedAt: null } })).resolves.toBe(0);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("never repeats a build, which has given its product back by then", async () => {
    const { productId } = await openPreview();
    await deliverSpending(productId, runCapMicros);

    await expect(deliverSpending(productId, 1, { type: "profile.build" })).resolves.toBe(
      "acknowledged",
    );
  });

  it("is not tried again once the money is spent, and is reported once a day", async () => {
    const { productId } = await openPreview();
    await repositories.providerUsage.create({
      provider: "treg",
      operation: "preview:posts",
      units: 1,
      costMicros: runCapMicros,
      productId,
    });

    await expect(deliverSpending(productId, 1)).resolves.toBe("acknowledged");
    await expect(deliverSpending(productId, 1)).resolves.toBe("acknowledged");

    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), "warning", {
      extra: { kind: "preview", productId, reservedMicros: 0, settledMicros: runCapMicros },
    });
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("is dropped without a report when the run ended after the job started", async () => {
    const { productId } = await openPreview();
    const endAndSpend = async () => async () => {
      await prisma.product.update({
        where: { id: productId },
        data: { previewEndsAt: new Date() },
      });
      await reserveCost({ maxCostMicros: 1, operation: "posts", provider: "treg" });
    };

    await consumeEngineBatch(
      batchOf(
        delivery("ended", {
          type: "signals.grade",
          productId,
          campaignId: productId,
          signalIds: ["s_1"],
        }),
      ),
      { "signals.grade": endAndSpend },
    );

    expect(outcomes.get("ended")).toBe("acknowledged");
    expect(mockReportMessage).not.toHaveBeenCalled();
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("reports a call without a known cost as an error", async () => {
    const { productId } = await openPreview();

    await expect(deliverSpending(productId, undefined)).resolves.toBe("acknowledged");
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(expect.any(BudgetRefusedError), {
      extra: { phase: "engine_unknown_cost", productId },
    });
  });
});
