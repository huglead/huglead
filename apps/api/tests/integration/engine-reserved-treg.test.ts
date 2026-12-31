import { prisma, repositories } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { reservedTreg } from "../../src/engine/reserved-treg.js";
import { VendorError } from "../../src/engine/vendor-error.js";
import { env } from "../../src/env.js";
import { resetEngine, seedReadySubscriber, type Subscriber } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import { queueIsFull } from "../helpers/linkedin-answers.js";
import { TregMemory } from "../helpers/treg-memory.js";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const ENDPOINT = "example.read";
const CALL_URL = `https://treg.to/call/${ENDPOINT}?`;
const PAID = { "X-Treg-Cost-Micro": "4000" };
const REPLAYED = { "X-Treg-Cost-Micro": "0", "X-Treg-Idempotent-Replay": "true" };
const REPLAYED_WITH_COST = { ...REPLAYED, "X-Treg-Original-Cost-Micro": "4000" };

let product: Subscriber;

function ignoreVendorError(err: unknown): void {
  expect(err).toBeInstanceOf(VendorError);
}

async function ask(calls = 1): Promise<boolean> {
  const treg = await reservedTreg({
    attempt: { id: "run", nextRunAt: NOW },
    calls,
    maxCostMicros: 5000 * calls,
    monthlyMaxMicros: 20_000,
    operation: ENDPOINT,
    productId: product.id,
    reservation: `reserved:${String(calls)}`,
  });

  for (const item of Array.from({ length: treg === null ? 0 : calls }, (_, index) => index)) {
    await treg
      ?.request({
        endpoint: ENDPOINT,
        item,
        maxCostUsd: 0.005,
        method: "GET",
        params: {},
        schema: z.unknown(),
      })
      .catch(ignoreVendorError);
  }

  return treg !== null;
}

async function read(
  headers: Record<string, string>,
  { calls, status = httpStatus.OK }: { calls?: number; status?: number } = {},
): Promise<boolean> {
  answerFetch(CALL_URL, () => Response.json({}, { headers, status }));
  return ask(calls);
}

async function booked(calls = 1): Promise<number | undefined> {
  return (await repositories.providerUsage.findById(`reserved:${String(calls)}`))?.costMicros;
}

async function spend(costMicros: number): Promise<void> {
  await repositories.providerUsage.create({
    costMicros,
    createdAt: new Date(),
    operation: ENDPOINT,
    productId: product.id,
    provider: "treg",
    units: 1,
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  env.TREG_TOKEN = "treg-test-token";
  await resetEngine();
  installFetchRoutes();
  product = await seedReadySubscriber("reserved-treg");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  await resetEngine();
  await prisma.$disconnect();
});

describe("a reserved call that is repeated, on D1 (integration)", () => {
  it.each([
    ["that says what it cost", REPLAYED_WITH_COST],
    ["that does not", REPLAYED],
  ])("is booked at its real cost after an answer from memory %s", async (_, replayed) => {
    await read(PAID);
    await read(replayed);
    await expect(booked()).resolves.toBe(4000);

    await read(PAID, { calls: 2 });
    await read(replayed, { calls: 2 });
    await expect(booked(2)).resolves.toBe(8000);
  });

  it("is booked at the most while nobody knows what it cost, and then at what it did", async () => {
    await read({}, { status: httpStatus.BAD_GATEWAY });
    await expect(booked()).resolves.toBe(5000);
    await read(REPLAYED);
    await expect(booked()).resolves.toBe(5000);
    await read(REPLAYED_WITH_COST);
    await expect(booked()).resolves.toBe(4000);
  });

  it.each([
    { firstCost: 0, isLost: false, says: "came" },
    { firstCost: 5000, isLost: true, says: "was lost" },
  ])(
    "is booked at nothing while the queue is full, then at the one answer bought, after a first try that $says",
    async ({ firstCost, isLost }) => {
      const memory = new TregMemory();
      let answer = queueIsFull;
      let breaks = isLost;
      routeFetch(CALL_URL, async (request) => {
        const response = await memory.answerOnce(request, answer);

        if (breaks) {
          throw new TypeError("connection lost");
        }

        return response;
      });

      await ask();
      await expect(booked()).resolves.toBe(firstCost);

      breaks = false;
      await ask();
      await expect(booked()).resolves.toBe(0);

      answer = () => Response.json({}, { headers: PAID });
      await ask();
      await expect(booked()).resolves.toBe(4000);
      await ask();
      await expect(booked()).resolves.toBe(4000);
    },
  );

  it("stays booked at the most when the answer under a new key may still cost something", async () => {
    const memory = new TregMemory();
    routeFetch(CALL_URL, async (request) => {
      await memory.answerOnce(request, queueIsFull);
      throw new TypeError("connection lost");
    });
    await ask();

    routeFetch(CALL_URL, async (request) =>
      memory.answerOnce(request, () => Response.json({}, { status: httpStatus.BAD_GATEWAY })),
    );
    await ask();

    await expect(booked()).resolves.toBe(5000);
  });

  it("needs no more money the same day, and is reserved again later", async () => {
    await read(PAID);
    await spend(16_000);

    await expect(read(REPLAYED)).resolves.toBe(true);
    await expect(booked()).resolves.toBe(4000);

    vi.setSystemTime(NOW.getTime() + time.ONE_DAY);
    await expect(read(PAID)).resolves.toBe(false);
  });

  it("is reserved again when the first try was free", async () => {
    await read({ "X-Treg-Cost-Micro": "0" }, { status: httpStatus.SERVICE_UNAVAILABLE });
    await expect(booked()).resolves.toBe(0);
    await spend(16_000);

    await expect(read(PAID)).resolves.toBe(false);
  });
});
