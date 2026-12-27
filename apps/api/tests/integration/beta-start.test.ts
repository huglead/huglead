import { errors, httpStatus, time } from "@huglead/shared/constants";
import { BetaStartResponseSchema } from "@huglead/shared/dtos";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { previewConstants } from "../../src/engine/preview/constants.js";
import type { PreviewStart } from "../../src/services/preview.service.js";
import { failNextSend, sentJobs } from "../helpers/cloudflare-workers.js";
import { resetEngine } from "../helpers/engine-source.js";
import {
  deleteStarters,
  previewTimes,
  seedOwned,
  seedStarter,
  subscribePaying,
} from "../helpers/preview.js";
import { sessionClient } from "../helpers/session-client.js";

type Starter = PreviewStart["user"];

const { mockGetSession, mockReportError, stage } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
  stage: { launchStage: "beta" },
}));

await vi.hoisted(async () => (await import("../helpers/launch-stage.js")).restartInStage("beta"));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
}));

vi.mock("@huglead/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@huglead/shared/constants")>();

  return Object.defineProperty({ ...actual }, "launchStage", { get: () => stage.launchStage });
});

const { app } = await import("../../src/app.js");
const { prisma, repositories } = await import("@huglead/db");
const { previewService } = await import("../../src/services/index.js");
const { finishPaidOnboardings } = await import("../../src/engine/preview/resume-paid-work.js");

const web = sessionClient(app, mockGetSession);
const { betaStartMs, places } = previewConstants;
const STARTED = { status: "started" };
const LIMIT_REACHED = { reason: "limit_reached", status: "refused" };
const NOT_ALLOWED = { reason: "not_allowed", status: "refused" };
const NOT_READY = { reason: "not_ready", status: "refused" };

type Product = Awaited<ReturnType<typeof seedOwned>>;

let addressCount = 0;

function newIpAddress(): string {
  addressCount += 1;
  return `203.0.113.${String(addressCount)}`;
}

function newEmail(): string {
  return `${randomUUID()}@studio.example`;
}

async function start(user: Starter, { organizationId }: Product, ipAddress = newIpAddress()) {
  return previewService.startBeta({ ipAddress, organizationId, user });
}

async function seedReviewed(starter: Starter, data: Parameters<typeof seedOwned>[1] = {}) {
  return seedOwned(starter, { onboardingStep: "review", ...data });
}

async function startedAt({ organizationId }: Product): Promise<Date | null> {
  const { betaStartedAt } = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
  });

  return betaStartedAt;
}

function buildOf({ id: productId }: Product) {
  return { type: "profile.build", productId, startedAt: expect.any(String) };
}

async function post(user: Starter, { organizationId }: Product): Promise<Response> {
  return web(user, "POST", `/organizations/${organizationId}/beta`);
}

async function addMember({ organizationId }: Product, role: "admin" | "member"): Promise<Starter> {
  const starter = await seedStarter(newEmail());
  await prisma.organizationMember.create({ data: { organizationId, role, userId: starter.id } });

  return starter;
}

beforeEach(async () => {
  addressCount = 0;
  stage.launchStage = "beta";
  mockReportError.mockReset();
  await resetEngine();
  await deleteStarters();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await resetEngine();
  await deleteStarters();
  await prisma.$disconnect();
});

describe("POST /api/organizations/{organizationId}/beta, on D1 (integration)", () => {
  it("starts the full search once, also for an owner who asks again", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);

    for (const _press of [1, 2]) {
      const response = await post(robin, product);

      expect(response.status).toBe(httpStatus.OK);
      expect(BetaStartResponseSchema.parse(await response.json()).data).toEqual(STARTED);
    }

    await expect(startedAt(product)).resolves.toEqual(expect.any(Date));
    await expect(repositories.product.findById(product.id)).resolves.toMatchObject({
      status: "building",
    });
    expect(sentJobs).toEqual([buildOf(product)]);
  });

  it("refuses an admin, a member, an outsider and a guest, and stores and queues nothing", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);
    const outsider = await seedStarter(newEmail());

    for (const [user, status] of [
      [await addMember(product, "admin"), httpStatus.PAYMENT_REQUIRED],
      [await addMember(product, "member"), httpStatus.PAYMENT_REQUIRED],
      [outsider, httpStatus.NOT_FOUND],
    ] as const) {
      await expect(post(user, product)).resolves.toMatchObject({ status });
      await expect(start(user, product)).resolves.toEqual(NOT_ALLOWED);
    }

    await expect(start({ ...robin, emailVerified: false }, product)).resolves.toEqual(NOT_ALLOWED);
    mockGetSession.mockResolvedValue(null);
    const path = `/api/organizations/${product.organizationId}/beta`;
    await expect(app.request(path, { method: "POST" })).resolves.toMatchObject({
      status: httpStatus.UNAUTHORIZED,
    });
    await expect(startedAt(product)).resolves.toBeNull();
    expect(sentJobs).toEqual([]);
  });

  it("is gone once the beta is over", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);
    stage.launchStage = "paid";

    const response = await post(robin, product);

    expect(response.status).toBe(httpStatus.NOT_FOUND);
    await expect(response.json()).resolves.toMatchObject({ message: errors.NOT_FOUND });
    await expect(start(robin, product)).resolves.toEqual(NOT_ALLOWED);
    await expect(startedAt(product)).resolves.toBeNull();
  });
});

describe("PreviewService.startBeta, on D1 (integration)", () => {
  it("starts one search and takes one place when it is asked several times at once", async () => {
    const robin = await seedStarter(newEmail());
    const first = await seedReviewed(robin);
    const ipAddress = newIpAddress();

    const outcomes = await Promise.all(
      Array.from({ length: 4 }, async () => start(robin, first, ipAddress)),
    );

    expect(outcomes).toContainEqual(STARTED);
    expect(outcomes.filter(({ status }) => status === "refused")).toEqual(
      outcomes.filter(({ status }) => status === "refused").map(() => NOT_READY),
    );
    await expect(start(robin, first, ipAddress)).resolves.toEqual(STARTED);
    expect(sentJobs).toEqual([buildOf(first)]);

    for (let count = 1; count < places.betaStartsPerPerson.count; count += 1) {
      await expect(start(robin, await seedReviewed(robin))).resolves.toEqual(STARTED);
    }

    await expect(start(robin, await seedReviewed(robin))).resolves.toEqual(LIMIT_REACHED);
  });

  it("asks to wait while another request is starting it", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);
    const { startBeta } = repositories.organization;
    const during: unknown[] = [];
    vi.spyOn(repositories.organization, "startBeta")
      .mockImplementationOnce(async (...input) => {
        during.push(await start(robin, product));
        return startBeta.apply(repositories.organization, input);
      })
      .mockResolvedValueOnce(false);

    await expect(start(robin, product)).resolves.toEqual(STARTED);
    expect(during).toEqual([NOT_READY]);
  });

  it.each([
    ["a canceled subscription", { onboardingStep: null }, "canceled"],
    ["leads from an earlier preview", { previewEndsAt: previewTimes.ended() }, null],
    ["a stored step after the review", { onboardingStep: "payment" }, null],
  ] as const)("starts an organization with %s", async (_case, data, status) => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin, data);

    if (status !== null) {
      await subscribePaying(product.organizationId, status);
    }

    await expect(start(robin, product)).resolves.toEqual(STARTED);
    await expect(startedAt(product)).resolves.toEqual(expect.any(Date));
  });

  it("has nothing to start for an organization with a live subscription or a deleted one", async () => {
    const robin = await seedStarter(newEmail());
    const paying = await seedReviewed(robin);
    await subscribePaying(paying.organizationId);
    const deleted = await seedReviewed(robin);
    await prisma.organization.update({
      where: { id: deleted.organizationId },
      data: { deletedAt: new Date() },
    });

    for (const product of [paying, deleted]) {
      await expect(start(robin, product)).resolves.toEqual(NOT_ALLOWED);
      await expect(startedAt(product)).resolves.toBeNull();
    }

    expect(sentJobs).toEqual([]);
  });

  it("asks to wait while the profile is read or empty, and takes no place", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin, { status: "building", updatedAt: new Date() });

    for (let count = 0; count <= places.betaStartsPerPerson.count; count += 1) {
      await expect(start(robin, product)).resolves.toEqual(NOT_READY);
    }

    await prisma.product.update({
      where: { id: product.id },
      data: { offer: "", status: "needs_description" },
    });
    await expect(start(robin, product)).resolves.toEqual(NOT_READY);
    await prisma.product.update({
      where: { id: product.id },
      data: { description: "Reminds late payers" },
    });
    await expect(start(robin, product)).resolves.toEqual(STARTED);
  });

  it("allows three a year for one person, also in another account of the same mailbox", async () => {
    const robin: Starter = { ...(await seedStarter(newEmail())), email: "robindoe@gmail.com" };
    const outcomes = [];

    for (let count = 0; count < places.betaStartsPerPerson.count; count += 1) {
      outcomes.push(await start(robin, await seedReviewed(robin)));
    }

    expect(outcomes).toEqual([STARTED, STARTED, STARTED]);
    const alias: Starter = {
      ...(await seedStarter(newEmail())),
      email: "robin.doe+leads@gmail.com",
    };

    for (const user of [robin, alias, { ...robin, email: newEmail() }]) {
      const fourth = await seedReviewed(user);

      await expect(start(user, fourth)).resolves.toEqual(LIMIT_REACHED);
      await expect(startedAt(fourth)).resolves.toBeNull();
    }

    expect(sentJobs).toHaveLength(places.betaStartsPerPerson.count);
  });

  it("allows two for one website and five a day from one network, and gives back other places", async () => {
    const outcomes = [];

    for (const url of [
      "https://acme.example",
      "https://www.acme.example/a",
      "https://acme.example",
    ]) {
      const starter = await seedStarter(newEmail());
      outcomes.push(await start(starter, await seedReviewed(starter, { url })));
    }

    expect(outcomes).toEqual([STARTED, STARTED, LIMIT_REACHED]);

    const refused = await seedStarter(newEmail());

    for (let count = 0; count < places.betaStartsPerPerson.count; count += 1) {
      const blocked = await seedReviewed(refused, { url: "https://acme.example" });
      await expect(start(refused, blocked)).resolves.toEqual(LIMIT_REACHED);
    }

    await expect(start(refused, await seedReviewed(refused))).resolves.toEqual(STARTED);

    const ipAddress = newIpAddress();
    const fromNetwork = [];

    for (let count = 0; count <= places.betaStartsPerIpAddress.count; count += 1) {
      const starter = await seedStarter(newEmail());
      fromNetwork.push(await start(starter, await seedReviewed(starter, { url: null }), ipAddress));
    }

    expect(fromNetwork).toEqual([
      ...Array.from({ length: places.betaStartsPerIpAddress.count }, () => STARTED),
      LIMIT_REACHED,
    ]);
  });

  it("gives its places back when it can't store the start, so the next try works", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);

    for (let count = 0; count < places.betaStartsPerPerson.count; count += 1) {
      vi.spyOn(repositories.organization, "startBeta").mockRejectedValueOnce(new Error("D1 down"));
      await expect(start(robin, product)).rejects.toThrow("D1 down");
    }

    await expect(start(robin, product)).resolves.toEqual(STARTED);
  });

  it("takes no second place for an organization whose first try was cut off", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);
    await start(robin, product);
    await prisma.organization.update({
      where: { id: product.organizationId },
      data: { betaStartedAt: null },
    });
    vi.useFakeTimers({ now: Date.now() + betaStartMs + time.ONE_SECOND, toFake: ["Date"] });
    await prisma.product.update({ where: { id: product.id }, data: { status: "ready" } });
    await expect(start(robin, product)).resolves.toEqual(STARTED);

    for (let count = 1; count < places.betaStartsPerPerson.count; count += 1) {
      await expect(start(robin, await seedReviewed(robin))).resolves.toEqual(STARTED);
    }
  });

  it("stays started when the queue refuses the search, which the next tick starts", async () => {
    const robin = await seedStarter(newEmail());
    const product = await seedReviewed(robin);
    failNextSend(new Error("queue unavailable"));

    await expect(start(robin, product)).resolves.toEqual(STARTED);
    await expect(startedAt(product)).resolves.toEqual(expect.any(Date));
    expect(sentJobs).toEqual([]);
    expect(mockReportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "queue unavailable" }),
      { extra: { organizationId: product.organizationId, phase: "beta_start" } },
    );

    await finishPaidOnboardings();

    expect(sentJobs).toEqual([buildOf(product)]);
  });
});
