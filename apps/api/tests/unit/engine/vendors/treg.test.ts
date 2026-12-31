import { httpStatus } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import type { ProviderUsageInput } from "../../../../src/engine/usage.js";
import { tregClient, type TregRequest } from "../../../../src/engine/vendors/treg.js";
import { usableItems } from "../../../../src/engine/vendors/vendor-answer.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../../../helpers/fetch-routes.js";
import { TregMemory } from "../../../helpers/treg-memory.js";

interface MockEnv {
  TREG_TOKEN: string | undefined;
}

const { mockEnv } = vi.hoisted(() => {
  const env: MockEnv = { TREG_TOKEN: undefined };
  return { mockEnv: env };
});

vi.mock("../../../../src/env.js", () => ({ env: mockEnv }));

const ENDPOINT = "example.posts.search";
const CALL_URL = `https://treg.to/call/${ENDPOINT}`;
const NEXT_RUN = new Date("2026-12-24T12:00:00.000Z");

const PostsSchema = z.object({ elements: usableItems(z.object({ id: z.string() })) });

const search: TregRequest<z.infer<typeof PostsSchema>> = {
  endpoint: ENDPOINT,
  method: "POST",
  params: { search: "orbit login", page: 1 },
  maxCostUsd: 0.005,
  item: 1,
  schema: PostsSchema,
};

const found = { elements: [{ id: "post-1" }], status: httpStatus.OK };

const usage: ProviderUsageInput[] = [];
const client = tregClient({ id: "query-1", nextRunAt: NEXT_RUN }, async (row) => {
  usage.push(row);
});

interface AnswerCase {
  body: unknown;
  headers: Record<string, string>;
}

function answer(
  body: unknown,
  headers: Record<string, string>,
  status: number = httpStatus.OK,
): void {
  answerFetch(CALL_URL, () => Response.json(body, { status, headers }));
}

function answerInTurn(...answers: (() => Response)[]): (string | null)[] {
  const keys: (string | null)[] = [];
  const memory = new TregMemory();
  const left = [...answers];

  routeFetch(CALL_URL, async (request) => {
    keys.push(request.headers.get("idempotency-key"));
    return memory.answerOnce(request, () => (left.shift() ?? foundPost)());
  });

  return keys;
}

function foundPost(): Response {
  return Response.json(found, { headers: { "X-Treg-Cost-Micro": "4000" } });
}

function fullQueue(costMicros = 0): Response {
  return Response.json(
    { error: "Robin Example", status: httpStatus.TOO_MANY_REQUESTS, data: null },
    { headers: { "X-Treg-Cost-Micro": String(costMicros), "X-Treg-Result-State": "empty" } },
  );
}

function usageOf(costMicros: number): ProviderUsageInput {
  return { provider: "treg", operation: ENDPOINT, units: 1, costMicros };
}

beforeEach(() => {
  usage.length = 0;
  mockEnv.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tregClient", () => {
  it("sends the token, price ceiling and idempotency key, and records the charge", async () => {
    const requests = answerFetch(CALL_URL, () =>
      Response.json(found, { headers: { "X-Treg-Cost-Micro": "4000" } }),
    );

    await expect(client.request(search)).resolves.toEqual({ elements: [{ id: "post-1" }] });

    const [request] = requests;
    expect(request?.method).toBe("POST");
    expect(request?.headers.get("x-treg-token")).toBe("treg-test-token");
    expect(request?.headers.has("authorization")).toBe(false);
    expect(request?.headers.get("x-treg-route-max-cost")).toBe("0.005");
    expect(request?.headers.get("cache-control")).toBe("no-cache");
    expect(request?.headers.get("idempotency-key")).toBe(
      `query-1:${String(NEXT_RUN.getTime())}:${ENDPOINT}:1`,
    );
    await expect(request?.json()).resolves.toEqual({ search: "orbit login", page: 1 });
    expect(usage).toEqual([usageOf(4000)]);
  });

  it("puts the parameters of a GET in its query string", async () => {
    const requests = answerFetch(`${CALL_URL}?search=c%2B%2B+orbit&page=1`, () =>
      Response.json(found),
    );

    await client.request({ ...search, method: "GET", params: { search: "c++ orbit", page: 1 } });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe("GET");
  });

  it("records the price ceiling for a success without a cost, and nothing for a failure", async () => {
    answer(found, {});
    await client.request(search);
    answer({}, {}, httpStatus.BAD_GATEWAY);
    await expect(client.request(search)).rejects.toMatchObject({ status: httpStatus.BAD_GATEWAY });

    expect(usage).toEqual([usageOf(5000), { ...usageOf(0), isCostUnknown: true }]);
  });

  it.each<AnswerCase & { charged: number; isCostUnknown: boolean; says: string; status: number }>([
    {
      says: "that it still works on it",
      body: found,
      headers: {},
      status: httpStatus.ACCEPTED,
      charged: 5000,
      isCostUnknown: true,
    },
    {
      says: "nothing about the price of a failure",
      body: {},
      headers: {},
      status: httpStatus.BAD_GATEWAY,
      charged: 0,
      isCostUnknown: true,
    },
    {
      says: "what a failure cost",
      body: {},
      headers: { "X-Treg-Cost-Micro": "4000" },
      status: httpStatus.BAD_GATEWAY,
      charged: 4000,
      isCostUnknown: false,
    },
    {
      says: "that it failed itself",
      body: {},
      headers: { "X-Treg-Error": "1" },
      status: httpStatus.SERVICE_UNAVAILABLE,
      charged: 0,
      isCostUnknown: false,
    },
    {
      says: "that the same call is still running",
      body: { detail: { error: "idempotency_in_progress" } },
      headers: { "X-Treg-Cost-Micro": "0", "X-Treg-Error": "1" },
      status: httpStatus.CONFLICT,
      charged: 0,
      isCostUnknown: true,
    },
    {
      says: "no",
      body: {},
      headers: {},
      status: httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS,
      charged: 0,
      isCostUnknown: false,
    },
  ])(
    "knows whether the cost is known when treg says $says",
    async ({ body, charged, headers, isCostUnknown, status }) => {
      answer(body, headers, status);

      await expect(client.request(search)).rejects.toMatchObject({ isCostUnknown, status });
      expect(usage).toEqual([
        { ...usageOf(charged), ...(isCostUnknown && charged === 0 && { isCostUnknown }) },
      ]);
    },
  );

  it.each<AnswerCase & { sign: string; status: number }>([
    {
      sign: "a 404 in the body",
      body: { elements: null, status: httpStatus.NOT_FOUND },
      headers: {},
      status: httpStatus.OK,
    },
    {
      sign: "the empty header",
      body: {},
      headers: { "X-Treg-Result-State": "empty" },
      status: httpStatus.NOT_FOUND,
    },
    {
      sign: "a refused request it calls empty",
      body: { data: null, status: httpStatus.BAD_REQUEST },
      headers: { "X-Treg-Result-State": "empty" },
      status: httpStatus.OK,
    },
  ])("reads $sign as an empty result", async ({ body, headers, status }) => {
    answer(body, { "X-Treg-Cost-Micro": "4000", ...headers }, status);

    await expect(client.request(search)).resolves.toBeNull();
    expect(usage).toEqual([usageOf(4000)]);
  });

  it.each<AnswerCase & { error: object; problem: string }>([
    {
      problem: "a status in the body",
      body: { elements: null, status: httpStatus.SERVICE_UNAVAILABLE, error: "Robin Example" },
      headers: {},
      error: { status: httpStatus.SERVICE_UNAVAILABLE, code: null },
    },
    {
      problem: "a failed upstream",
      body: found,
      headers: { "X-Treg-Upstream-Failed": "1" },
      error: { status: httpStatus.FAILED_DEPENDENCY, code: null },
    },
    {
      problem: "a missing list",
      body: { status: httpStatus.OK },
      headers: {},
      error: { status: httpStatus.OK, code: "invalid_response" },
    },
    {
      problem: "no usable item",
      body: { elements: [{ name: "Robin Example" }, 7] },
      headers: {},
      error: { status: httpStatus.OK, code: "invalid_response" },
    },
  ])("fails on a 200 with $problem, retryable only when free", async ({ body, headers, error }) => {
    answer(body, { "X-Treg-Cost-Micro": "0", ...headers });
    const free = client.request(search);
    await expect(free).rejects.toMatchObject({ ...error, retryable: true });
    await expect(free).rejects.not.toThrow("Robin Example");

    answer(body, { "X-Treg-Cost-Micro": "4000", ...headers });
    await expect(client.request(search)).rejects.toMatchObject({ ...error, retryable: false });

    expect(usage).toEqual([usageOf(0), usageOf(4000)]);
  });

  it.each([
    ["a full queue", httpStatus.TOO_MANY_REQUESTS],
    ["a timeout", httpStatus.REQUEST_TIMEOUT],
    ["an outage", httpStatus.BAD_GATEWAY],
  ])("takes %s that it calls empty for a failure", async (_, status) => {
    answer(
      { error: "Robin Example", status, data: null },
      { "X-Treg-Cost-Micro": "0", "X-Treg-Result-State": "empty" },
    );

    await expect(client.request(search)).rejects.toMatchObject({
      isFree: true,
      retryable: true,
      status,
    });
    expect(usage).toEqual([usageOf(0)]);
  });

  it("asks under a new key once a full queue is replayed, and never again once it was answered", async () => {
    const keys = answerInTurn(fullQueue, fullQueue, foundPost);
    const isBusy = { status: httpStatus.TOO_MANY_REQUESTS };

    await expect(client.request(search)).rejects.toMatchObject(isBusy);
    await expect(client.request(search)).rejects.toMatchObject(isBusy);
    await expect(client.request(search)).resolves.toEqual({ elements: [{ id: "post-1" }] });
    expect(client.isReplay()).toBe(false);
    await expect(client.request(search)).resolves.toEqual({ elements: [{ id: "post-1" }] });
    expect(client.isReplay()).toBe(true);

    const [first] = keys;
    const [second, third] = [2, 3].map((turn) => `${String(first)}:${String(turn)}`);
    expect(keys).toEqual([first, first, second, first, second, third, first, second, third]);
    expect(usage).toEqual([
      usageOf(0),
      { ...usageOf(0), replayedCostMicros: 0 },
      { ...usageOf(4000), replayedCostMicros: 0 },
      { ...usageOf(0), replayedCostMicros: 4000 },
    ]);
  });

  it("asks under ten keys at most, and still fails after that", async () => {
    const keys = answerInTurn(...Array.from({ length: 12 }, () => fullQueue));

    for (const _try of Array.from({ length: 12 })) {
      await expect(client.request(search)).rejects.toMatchObject({ isFree: true, retryable: true });
    }

    expect(new Set(keys).size).toBe(10);
    expect(usage).toHaveLength(12);
  });

  it.each([
    ["was paid for", { "X-Treg-Original-Cost-Micro": "4000" }],
    ["does not say what it cost", {}],
  ])("asks nothing new when a replayed full queue %s", async (_, original) => {
    const requests = answerFetch(CALL_URL, () =>
      Response.json(
        { status: httpStatus.TOO_MANY_REQUESTS },
        {
          headers: { "X-Treg-Cost-Micro": "0", "X-Treg-Idempotent-Replay": "true", ...original },
        },
      ),
    );

    await expect(client.request(search)).rejects.toMatchObject({
      status: httpStatus.TOO_MANY_REQUESTS,
    });
    expect(requests).toHaveLength(1);
  });

  it("buys at most one answer and records each call at most once, whatever the provider does", async () => {
    const bought = { costMicros: 4000, isLost: false, reply: "found" } as const;
    const fresh = fc.record({
      costMicros: fc.constantFrom(0, 4000),
      isLost: fc.boolean(),
      reply: fc.constantFrom("busy", "empty", "found", "unusable"),
    });
    const bodies = {
      busy: { status: httpStatus.TOO_MANY_REQUESTS },
      empty: { status: httpStatus.NOT_FOUND },
      found,
      unusable: { status: httpStatus.OK },
    };

    await fc.assert(
      fc.asyncProperty(fc.array(fresh, { maxLength: 8 }), async (answers) => {
        usage.length = 0;
        const memory = new TregMemory();
        const left = [...answers];
        const paid: number[] = [];

        routeFetch(CALL_URL, async (request) => {
          let isLost = false;
          const response = await memory.answerOnce(request, () => {
            const next = left.shift() ?? bought;
            const { costMicros, reply } = next;
            ({ isLost } = next);
            paid.push(...(costMicros > 0 ? [costMicros] : []));

            return Response.json(bodies[reply], {
              headers: { "X-Treg-Cost-Micro": String(costMicros) },
            });
          });

          if (isLost) {
            throw new TypeError("connection lost");
          }

          return response;
        });

        for (const index of [...answers.keys(), answers.length]) {
          await Promise.allSettled([client.request(search)]);
          expect(usage.length).toBeLessThanOrEqual(index + 1);
        }

        const recorded = usage.map(({ costMicros }) => costMicros);
        expect(paid.length).toBeLessThanOrEqual(1);
        expect(recorded.filter((costMicros) => costMicros !== 0)).toEqual(
          paid.slice(0, recorded.some(Boolean) ? 1 : 0),
        );
      }),
    );
  });

  it("knows a replayed answer, and never retries one that was charged the first time", async () => {
    const replay = {
      "X-Treg-Cost-Micro": "0",
      "X-Treg-Idempotent-Replay": "true",
      "X-Treg-Original-Cost-Micro": "4000",
    };
    answer({ status: httpStatus.OK }, replay);
    await expect(client.request(search)).rejects.toMatchObject({
      code: "invalid_response",
      retryable: false,
    });
    expect(client.isReplay()).toBe(true);

    answer(found, { "X-Treg-Cost-Micro": "4000" });
    await client.request(search);
    expect(client.isReplay()).toBe(false);
    expect(usage).toEqual([{ ...usageOf(0), replayedCostMicros: 4000 }, usageOf(4000)]);
  });

  it.each([
    { status: httpStatus.CONFLICT, retryable: true },
    { status: httpStatus.FAILED_DEPENDENCY, retryable: true },
    { status: httpStatus.TOO_MANY_REQUESTS, retryable: true },
    { status: httpStatus.PAYMENT_REQUIRED, retryable: false },
  ])("names treg's own code for status $status", async ({ status, retryable }) => {
    const body = { detail: { error: "example_code", message: "Robin Example" } };

    answer(body, { "X-Treg-Error": "1" }, status);
    const failure = client.request(search);
    await expect(failure).rejects.toMatchObject({ status, code: "example_code", retryable });
    await expect(failure).rejects.not.toThrow("Robin Example");

    answer(body, {}, status);
    await expect(client.request(search)).rejects.toMatchObject({ status, code: null });
  });

  it.each([
    { key: "no token", value: undefined },
    { key: "a token that does not fit in a header", value: "treg-test-token\nrest" },
  ])("fails for good with $key, without naming it", async ({ value }) => {
    mockEnv.TREG_TOKEN = value;
    const requests = answerFetch(CALL_URL, () => Response.json(found));

    const failure: unknown = await client.request(search).catch((err: unknown) => err);

    expect(failure).toMatchObject({ retryable: false, code: "missing_key" });
    expect(String(failure)).not.toContain("treg-test-token");
    expect(requests).toEqual([]);
    expect(usage).toEqual([]);
  });
});
