import type { Domain } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setUpInboxkit } from "../helpers/domains.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import type { FakeInboxkit } from "../helpers/fake-inboxkit.js";

const { mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");
const { checkDomainOrders } = await import("../../src/engine/domains/check-orders.js");

const ORDERED_AT = new Date("2027-01-02T12:00:00.000Z");
const LOST = [
  "cancelled",
  "deleted",
  "no_longer_available",
  "payment_failed",
  "refunded",
  "refunded_due_to_banned_keywords",
];

let inboxkit: FakeInboxkit;

async function seedOrder(name: string, data: Partial<Domain> = {}): Promise<string> {
  const { id } = await prisma.domain.create({
    data: { createdAt: ORDERED_AT, name, orderedAt: ORDERED_AT, status: "ordering", ...data },
  });

  return id;
}

async function checkAfter(ms: number): Promise<void> {
  await checkDomainOrders(new Date(ORDERED_AT.getTime() + ms));
}

async function statusOf(id: string): Promise<string | undefined> {
  return (await prisma.domain.findUnique({ where: { id } }))?.status;
}

beforeEach(() => {
  vi.clearAllMocks();
  serveDurableObjects();
  inboxkit = setUpInboxkit();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await prisma.domain.deleteMany();
});

describe("domain orders, every five minutes (integration)", () => {
  it("follows an order whose answer was lost until the domain is active", async () => {
    const id = await seedOrder("getacme.com");

    await checkAfter(time.FIVE_MINUTES);
    await expect(statusOf(id)).resolves.toBe("ordering");

    const { uid } = inboxkit.addDomain("getacme.com");
    await checkAfter(2 * time.FIVE_MINUTES);
    await expect(prisma.domain.findUnique({ where: { id } })).resolves.toMatchObject({
      inboxkitId: uid,
      status: "registering",
    });

    for (const status of ["inactive", "dns_setup_pending", "something_new"]) {
      inboxkit.change("getacme.com", status);
      await checkAfter(time.ONE_DAY);
      await expect(statusOf(id)).resolves.toBe("registering");
    }

    inboxkit.change("getacme.com", "active");
    await checkAfter(time.ONE_DAY);
    await expect(statusOf(id)).resolves.toBe("active");

    inboxkit.requests.length = 0;
    await checkAfter(time.ONE_DAY);
    expect(inboxkit.requests).toEqual([]);
    expect(inboxkit.orders).toEqual([]);
    expect(mockReportMessage).not.toHaveBeenCalled();
  });

  it("calls an order stuck after an hour without the domain, tells us once and orders nothing", async () => {
    const id = await seedOrder("getacme.com");
    inboxkit.addDomain("getacme.com", "pending_payment");
    inboxkit.addDomain("getacme.company.com");

    await checkAfter(time.ONE_HOUR - 1);
    await expect(statusOf(id)).resolves.toBe("ordering");

    await Promise.all([checkAfter(time.ONE_HOUR), checkAfter(time.ONE_HOUR)]);
    await checkAfter(time.ONE_DAY);

    await expect(statusOf(id)).resolves.toBe("stuck");
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("stuck"),
      "error",
      { extra: { domainId: id, name: "getacme.com" } },
    );
    expect(inboxkit.orders).toEqual([]);
  });

  it.each(LOST)("calls a domain that is %s lost, and tells us", async (status) => {
    const { uid } = inboxkit.addDomain("getacme.com", status);
    const registering = await seedOrder("getacme.com", { inboxkitId: uid, status: "registering" });

    await checkAfter(time.FIVE_MINUTES);

    await expect(statusOf(registering)).resolves.toBe("failed");
    expect(mockReportMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("lost"),
      "error",
      { extra: { domainId: registering, name: "getacme.com" } },
    );
  });

  it("takes the domain that is kept over an old one, and never one of another order", async () => {
    const old = inboxkit.addDomain("getacme.com", "cancelled");
    await seedOrder("getacme.com", { inboxkitId: old.uid, status: "failed" });
    const id = await seedOrder("getacme.com");

    await checkAfter(time.FIVE_MINUTES);
    await expect(statusOf(id)).resolves.toBe("ordering");

    inboxkit.addDomain("getacme.com", "refunded");
    const kept = inboxkit.addDomain("getacme.com", "active");
    await checkAfter(time.FIVE_MINUTES);

    await expect(prisma.domain.findUnique({ where: { id } })).resolves.toMatchObject({
      inboxkitId: kept.uid,
      status: "active",
    });
  });

  it("leaves a registered domain alone while the vendor doesn't list it", async () => {
    const id = await seedOrder("getacme.com", { inboxkitId: "d_gone", status: "registering" });

    await checkAfter(time.ONE_DAY);

    await expect(statusOf(id)).resolves.toBe("registering");
  });

  it("goes on with the other domains when one can't be loaded", async () => {
    const ids = [await seedOrder("getacme.com"), await seedOrder("getbolt.com")];
    inboxkit.addDomain("getacme.com", "active");
    inboxkit.addDomain("getbolt.com", "active");
    inboxkit.loseNextRequest("list");

    await checkAfter(time.FIVE_MINUTES);

    const statuses = await Promise.all(ids.map(statusOf));
    expect(statuses.toSorted()).toEqual(["active", "ordering"]);
    expect(mockReportError).toHaveBeenCalledOnce();
  });

  it("drops what was never ordered, and leaves an order alone that may still run", async () => {
    const running = await seedOrder("getacme.com");
    const unclaimed = await seedOrder("getbolt.com", { orderedAt: null });
    inboxkit.addDomain("getacme.com", "active");

    await checkAfter(time.THIRTY_SECONDS);
    await expect(statusOf(running)).resolves.toBe("ordering");
    await expect(statusOf(unclaimed)).resolves.toBe("ordering");

    await checkAfter(time.FIFTEEN_MINUTES);
    await expect(statusOf(unclaimed)).resolves.toBeUndefined();
  });

  it("does nothing without the vendor's secrets", async () => {
    env.INBOXKIT_API_KEY = undefined;
    const id = await seedOrder("getacme.com");

    await checkAfter(time.ONE_DAY);

    await expect(statusOf(id)).resolves.toBe("ordering");
  });
});
