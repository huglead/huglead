import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { INBOXKIT_ORIGIN, setUpInboxkit, SITE } from "../helpers/domains.js";
import { serveDurableObjects } from "../helpers/durable-objects.js";
import type { FakeDomain, FakeInboxkit } from "../helpers/fake-inboxkit.js";
import { routeOrigin } from "../helpers/fetch-routes.js";
import { removeSeededOrganizations, seedPaidOrganization } from "../helpers/organization-roster.js";

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

const { prisma } = await import("@huglead/db");
const { domainService } = await import("../../src/services/index.js");
const { checkDomainOrders } = await import("../../src/engine/domains/check-orders.js");

interface Buyer {
  organizationId: string;
  userId: string;
}

interface Ordered extends Buyer {
  id: string;
  name: string;
}

interface World {
  late: Array<() => Promise<void>>;
  ordered: Ordered[];
}

type Step = (world: World, first: number, second: number) => Promise<void>;

const NAMES = ["getexample.com", "useexample.com", "examplemail.com"];
const LOST = ["cancelled", "no_longer_available", "payment_failed", "refunded"];
const KEPT = ["active", "dns_setup_pending", "inactive", "something_new"];
const REFUSALS = [
  httpStatus.BAD_REQUEST,
  httpStatus.UNAUTHORIZED,
  httpStatus.PAYMENT_REQUIRED,
  httpStatus.CONFLICT,
  httpStatus.TOO_MANY_REQUESTS,
  httpStatus.INTERNAL_SERVER_ERROR,
] as const;
const OPERATIONS = ["register", "list", "search"] as const;
const WAITS = [time.ONE_MINUTE + 1, time.FIVE_MINUTES, time.ONE_HOUR, time.ONE_DAY];

let buyers: Buyer[];
let inboxkit: FakeInboxkit;

function at<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];

  if (item === undefined) {
    throw new Error("Nothing to pick from");
  }

  return item;
}

async function buy(buyer: number, name: number): Promise<void> {
  const order = domainService.buy({ ...at(buyers, buyer), name: at(NAMES, name) });
  await Promise.allSettled([order]);
}

function keptDomains(): FakeDomain[] {
  return [...inboxkit.domains.values()].filter(({ status }) => !LOST.includes(status));
}

function changeOneKept(index: number, status: string): void {
  const kept = keptDomains();

  if (kept.length > 0) {
    at(kept, index).status = status;
  }
}

async function pass({ late }: World, ms: number): Promise<void> {
  for (const arrive of late.splice(0)) {
    await arrive();
  }

  vi.setSystemTime(Date.now() + ms);
}

async function freeStuck(): Promise<void> {
  for (const { id, name } of await prisma.domain.findMany({ where: { status: "stuck" } })) {
    const isThere = [...inboxkit.domains.values()].some((domain) => domain.name === name);
    await prisma.domain.update({
      where: { id },
      data: { status: isThere ? "ordering" : "failed" },
    });
  }
}

const STEPS = {
  press: async (_, buyer, name) => buy(buyer, name),
  pressTwice: async (_, buyer, name) => {
    await Promise.all([buy(buyer, name), buy(buyer, name)]);
  },
  pressAllAtOnce: async (_, name) => {
    await Promise.all(buyers.map(async (_buyer, index) => buy(index, name + index)));
  },
  pressForTheSame: async (_, name) => {
    await Promise.all(buyers.map(async (_buyer, index) => buy(index, name)));
  },
  cron: async () => checkDomainOrders(),
  cronTwice: async () => {
    await Promise.all([checkDomainOrders(), checkDomainOrders()]);
  },
  pressDuringCron: async (_, buyer, name) => {
    await Promise.all([checkDomainOrders(), buy(buyer, name)]);
  },
  wait: async (world, long) => pass(world, at(WAITS, long)),
  freeStuck,
  keep: async (_, index, status) => changeOneKept(index, at(KEPT, status)),
  lose: async (_, index, status) => changeOneKept(index, at(LOST, status)),
  loseAnswer: async (_, operation) => inboxkit.loseNextAnswer(at(OPERATIONS, operation)),
  loseRequest: async (_, operation) => inboxkit.loseNextRequest(at(OPERATIONS, operation)),
  refuse: async (_, operation, status) =>
    inboxkit.refuseNext(at(OPERATIONS, operation), at(REFUSALS, status)),
  orderLate: async ({ late }) =>
    inboxkit.answerNext("register", async (next) => {
      late.push(next);
      throw new TypeError("The order timed out");
    }),
  emptyWallet: async () => void (inboxkit.wallet = 0),
  fillWallet: async () => void (inboxkit.wallet = 1_000),
} satisfies Record<string, Step>;

const stepName = fc.oneof(
  { arbitrary: fc.constantFrom("press", "cron", "wait"), weight: 5 },
  {
    arbitrary: fc.constantFrom("loseAnswer", "loseRequest", "lose", "orderLate", "refuse"),
    weight: 3,
  },
  {
    arbitrary: fc.constantFrom(
      "cronTwice",
      "emptyWallet",
      "fillWallet",
      "freeStuck",
      "keep",
      "pressAllAtOnce",
      "pressDuringCron",
      "pressForTheSame",
      "pressTwice",
    ),
    weight: 2,
  },
) satisfies fc.Arbitrary<keyof typeof STEPS>;

async function expectOneEach({ ordered }: World): Promise<void> {
  const held = await prisma.domain.findMany({ where: { status: { not: "failed" } } });
  const orderedIds = ordered.map(({ id }) => id);

  expect(new Set(orderedIds).size).toBe(orderedIds.length);

  for (const field of ["organizationId", "userId", "name"] as const) {
    const holders = held.map((domain) => domain[field]);
    expect(new Set(holders).size).toBe(holders.length);
  }

  const orders = keptDomains().map(({ name }) => ordered.findLast((order) => order.name === name));
  expect(new Set(orders.map((order) => order?.organizationId)).size).toBe(orders.length);
}

async function expectEveryOrderToEnd(world: World): Promise<void> {
  inboxkit.recover();
  await STEPS.fillWallet();

  for (let round = 0; round < 2; round += 1) {
    await pass(world, time.ONE_DAY);
    await checkDomainOrders();
    await freeStuck();
  }

  for (const domain of keptDomains()) {
    domain.status = "active";
  }

  await checkDomainOrders();
  await expectOneEach(world);

  const statuses = (await prisma.domain.findMany()).map(({ status }) => status);
  expect(statuses.filter((status) => status !== "active" && status !== "failed")).toEqual([]);
}

async function newWorld(): Promise<World> {
  await prisma.domain.deleteMany();
  serveDurableObjects();
  inboxkit = setUpInboxkit();
  const world: World = { late: [], ordered: [] };

  routeOrigin(INBOXKIT_ORIGIN, async (request) => {
    if (request.url.endsWith("/domains/register")) {
      const { domains } = Object(await request.clone().json());
      const { id, name, organizationId, userId } = await prisma.domain.findFirstOrThrow({
        where: { inboxkitId: null, name: domains[0].name, status: "ordering" },
      });
      world.ordered.push({
        id,
        name,
        organizationId: organizationId ?? "",
        userId: userId ?? "",
      });
    }

    return inboxkit.app.fetch(request);
  });

  return world;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const [first, second] = [await seedPaidOrganization(), await seedPaidOrganization()];
  const { organizationId } = second;
  await prisma.product.createMany({
    data: [first, second].map((organization) => ({
      competitors: [],
      name: "Example",
      organizationId: organization.organizationId,
      status: "ready",
      url: `https://${SITE}`,
    })),
  });
  buyers = [
    { organizationId: first.organizationId, userId: first.owner.id },
    { organizationId: first.organizationId, userId: first.admin.id },
    { organizationId, userId: second.owner.id },
    { organizationId, userId: first.owner.id },
  ];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await prisma.domain.deleteMany();
  await removeSeededOrganizations();
  await prisma.$disconnect();
});

async function expectAnyStepsToHold(): Promise<void> {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(stepName, fc.nat(5), fc.nat(5)), { maxLength: 30, size: "max" }),
      async (steps) => {
        const world = await newWorld();

        for (const [name, first, second] of steps) {
          await STEPS[name](world, first, second);
          await expectOneEach(world);
        }

        await expectEveryOrderToEnd(world);
      },
    ),
    {
      numRuns: 100,
      examples: [
        [
          [
            ["loseAnswer", 0, 0],
            ["pressTwice", 0, 0],
            ["cron", 0, 0],
            ["wait", 0, 0],
            ["cron", 0, 0],
            ["press", 1, 1],
          ],
        ],
        [
          [
            ["orderLate", 0, 0],
            ["pressAllAtOnce", 0, 0],
            ["wait", 2, 0],
            ["cron", 0, 0],
            ["freeStuck", 0, 0],
            ["press", 0, 1],
          ],
        ],
      ],
    },
  );
}

it(
  "orders a domain at most once and never two for an organization or a person, whatever gets lost, late, refused or pressed again",
  expectAnyStepsToHold,
  time.TWO_MINUTES,
);
