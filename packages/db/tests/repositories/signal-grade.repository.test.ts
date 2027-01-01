import type { Prisma } from "@prisma/client";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SignalGradeRepository,
  type SignalGradeRepositoryParams,
} from "../../src/repositories/signal-grade.repository.js";
import {
  EMPLOYEE_SIGNAL_ENDING,
  SignalRepository,
} from "../../src/repositories/signal.repository.js";
import {
  seedLead,
  seedOrganization,
  seedProduct,
  seedQuery,
  seedSignal,
  seedSubscription,
} from "../helpers/d1-fixtures.js";
import { readPlans } from "../helpers/query-plan.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const POSTED_AT = new Date("2026-06-01T00:00:00.000Z");
const NOW = new Date("2026-06-02T00:00:00.000Z");
const LATER = new Date("2026-06-03T00:00:00.000Z");
const PENDING = {
  now: NOW,
  peopleLimit: { max: 2500, since: new Date("2026-05-03T00:00:00.000Z") },
  previewEndsAfter: NOW,
  postedAfter: POSTED_AT,
  queryId: "q_1",
};
const PROPERTY_TIMEOUT_MS = 120_000;
const MEMBER_URL = "https://linkedin.com/in/ACoAAkim";
const PUBLIC_URL = "https://linkedin.com/in/kim";
const REACTION = {
  authorMemberUrl: MEMBER_URL,
  authorProfileUrl: MEMBER_URL,
  kind: "engaging",
  parentUrl: "https://linkedin.com/posts/1",
  source: "linkedin",
  text: "Reacted to a post by Ada of Orbit\n\nThe post: One",
} as const;

function grades(): SignalGradeRepository {
  return new SignalGradeRepository(d1.client);
}

async function seedCustomer(
  organizationId: string,
  status: "active" | "past_due" = "active",
): Promise<void> {
  await seedOrganization(d1.client, organizationId);
  await seedSubscription(d1.client, organizationId, { status });
}

async function subscribe(
  productId: string,
  organizationId: string,
  data: Partial<Prisma.ProductUncheckedCreateInput> = {},
): Promise<void> {
  await seedProduct(d1.client, productId, organizationId, data);
  await d1.client.productQuery.create({
    data: { campaignId: productId, productId, organizationId, queryId: "q_1" },
  });
}

async function subscribeSecondCampaign(): Promise<void> {
  const owner = { organizationId: "t_1", productId: "p_1" };
  await d1.client.campaign.create({ data: { ...owner, id: "c_2", name: "Second" } });
  await d1.client.productQuery.create({ data: { ...owner, campaignId: "c_2", queryId: "q_1" } });
}

async function seedLinkedSignals(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    await seedSignal(d1.client, id, { postedAt: POSTED_AT });
    await d1.client.querySignal.create({ data: { queryId: "q_1", signalId: id } });
  }
}

async function gradedPairs(): Promise<string[]> {
  const rows = await d1.client.signalGrade.findMany();
  return rows.map(({ productId, signalId }) => `${productId} ${signalId}`).toSorted();
}

async function gradeId(productId: string, signalId: string): Promise<string> {
  const row = await d1.client.signalGrade.findUniqueOrThrow({
    where: { campaignId_signalId: { campaignId: productId, signalId } },
  });

  return row.id;
}

beforeEach(async () => {
  await seedCustomer("t_1");
  await seedCustomer("t_2");
  await seedQuery(d1.client, "q_1");
});

describe("SignalGradeRepository.createPending on D1", () => {
  it("creates one row per subscriber and signal, however often it is asked", async () => {
    await seedCustomer("t_late", "past_due");
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_late", { status: "ready" });
    await seedLinkedSignals(["s_1", "s_2"]);
    await seedSignal(d1.client, "s_unlinked");
    const signalIds = ["s_1", "s_2", "s_unlinked"];

    await expect(grades().createPending({ ...PENDING, signalIds })).resolves.toBe(4);
    await expect(grades().createPending({ ...PENDING, signalIds })).resolves.toBe(0);

    await expect(gradedPairs()).resolves.toEqual(["p_1 s_1", "p_1 s_2", "p_2 s_1", "p_2 s_2"]);
    await expect(
      d1.client.signalGrade.findUniqueOrThrow({ where: { id: await gradeId("p_2", "s_1") } }),
    ).resolves.toMatchObject({
      organizationId: "t_late",
      queryId: "q_1",
      createdAt: NOW,
      gradedAt: null,
    });
  });

  it("narrows to one campaign, the given signals and those posted recently enough", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedLinkedSignals(["s_1", "s_2"]);
    await seedSignal(d1.client, "s_old", { postedAt: new Date("2026-05-31T23:59:59.999Z") });
    await d1.client.querySignal.create({ data: { queryId: "q_1", signalId: "s_old" } });

    await grades().createPending({ ...PENDING, campaignId: "p_1" });
    await expect(gradedPairs()).resolves.toEqual(["p_1 s_1", "p_1 s_2"]);

    await grades().createPending({ ...PENDING, signalIds: ["s_2"] });
    await expect(gradedPairs()).resolves.toEqual(["p_1 s_1", "p_1 s_2", "p_2 s_2"]);
  });

  it("takes more signals than one statement can bind", async () => {
    await subscribe("p_1", "t_1");
    const ids = Array.from({ length: 170 }, (_, index) => `s_${String(index)}`);
    await d1.client.signal.createMany({
      data: ids.map((id) => ({
        id,
        source: "reddit" as const,
        externalId: id,
        kind: "asking" as const,
        url: `https://forum.example/${id}`,
        text: "Invented",
        postedAt: POSTED_AT,
      })),
    });
    await d1.client.querySignal.createMany({
      data: ids.map((signalId) => ({ queryId: "q_1", signalId })),
    });

    await expect(grades().createPending({ ...PENDING, signalIds: ids })).resolves.toBe(170);
  });
});

describe("SignalGradeRepository.createPending for people under employees' posts, on D1", () => {
  function dayAt(day: number): Date {
    const date = new Date(NOW);
    date.setUTCDate(date.getUTCDate() + day);
    return date;
  }

  async function seedPeople(names: readonly string[], day = 0): Promise<string[]> {
    await d1.client.signal.createMany({
      data: names.map((id) => ({
        id,
        createdAt: dayAt(day),
        externalId: `reaction:${id}${EMPLOYEE_SIGNAL_ENDING}`,
        kind: "engaging" as const,
        postedAt: dayAt(day),
        source: "linkedin" as const,
        text: "Invented",
        url: `https://forum.example/${id}`,
      })),
    });
    await d1.client.querySignal.createMany({
      data: names.map((signalId) => ({ queryId: "q_1", signalId })),
    });

    return [...names];
  }

  function pendingAt(day: number, max: number) {
    return {
      ...PENDING,
      now: dayAt(day),
      peopleLimit: { max, since: dayAt(day - 30) },
      previewEndsAfter: dayAt(day),
      postedAfter: dayAt(day - 30),
    };
  }

  it("takes the newest of them up to the limit of each campaign, and every other signal", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedLinkedSignals(["page_1", "page_2"]);
    await seedPeople(["old_1", "old_2"], 0);
    await seedPeople(["new_1", "new_2"], 1);

    await expect(grades().createPending({ ...pendingAt(1, 3), campaignId: "p_1" })).resolves.toBe(
      5,
    );
    await expect(gradedPairs()).resolves.toEqual(
      ["new_1", "new_2", "old_1", "page_1", "page_2"].map((id) => `p_1 ${id}`),
    );
    await expect(grades().createPending(pendingAt(1, 3))).resolves.toBe(5);
    await expect(grades().createPending(pendingAt(1, 3))).resolves.toBe(0);
  });

  it("still counts those whose signals were deleted since, for 30 days", async () => {
    await subscribe("p_1", "t_1");
    await seedPeople(["a_1", "a_2", "a_3"], 0);
    await expect(grades().createPending(pendingAt(29, 4))).resolves.toBe(3);
    await new SignalRepository(d1.client).deleteWithoutLead(dayAt(1), 10);
    await expect(d1.client.signalGrade.count()).resolves.toBe(0);
    const signalIds = await seedPeople(["b_1", "b_2", "b_3"], 31);

    await expect(grades().createPending({ ...pendingAt(31, 4), signalIds })).resolves.toBe(1);
    await expect(grades().createPending({ ...pendingAt(58, 4), signalIds })).resolves.toBe(0);
    await expect(grades().createPending({ ...pendingAt(59, 4), signalIds })).resolves.toBe(2);

    await grades().deleteEmployeeBatches(dayAt(31));
    await expect(d1.client.employeeGradeBatch.findMany()).resolves.toHaveLength(2);
  });

  const STORES_GRADES = "row_number()";
  const STORES_BOOKING = 'INSERT INTO "employee_grade_batch"';

  function failingOnce(text: string): SignalGradeRepositoryParams {
    let isDown = true;
    const run = async <T>(sql: Prisma.Sql, send: () => Promise<T>): Promise<T> => {
      if (isDown && sql.sql.includes(text)) {
        isDown = false;
        throw new Error("D1 is down");
      }

      return send();
    };

    return {
      employeeGradeBatch: d1.client.employeeGradeBatch,
      signalGrade: d1.client.signalGrade,
      $executeRaw: async (sql) => run(sql, async () => d1.client.$executeRaw(sql)),
      $queryRaw: async (sql) => run(sql, async () => d1.client.$queryRaw(sql)),
    };
  }

  async function bookedSizes(): Promise<number[]> {
    const batches = await d1.client.employeeGradeBatch.findMany();
    return batches.map(({ size }) => size).toSorted((left, right) => left - right);
  }

  it.each([
    { change: "somebody was added", people: ["a_1", "a_2", "a_3", "b_1"] },
    { change: "somebody aged out", people: ["a_2", "a_3"] },
    { change: "nothing changed", people: ["a_1", "a_2", "a_3"] },
  ])("takes no place for grades that were not stored, also when $change since", async (retry) => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedPeople(["a_1", "a_2", "a_3"], 0);
    const failed = grades().createPending(pendingAt(1, 3), failingOnce(STORES_GRADES));
    await expect(failed).rejects.toThrow("D1 is down");
    await expect(gradedPairs()).resolves.toEqual([]);
    const { people } = retry;
    await d1.client.signal.deleteMany({ where: { id: { notIn: people } } });
    await seedPeople(
      people.filter((id) => id.startsWith("b_")),
      1,
    );

    const each = Math.min(3, people.length);
    await expect(grades().createPending(pendingAt(1, 3))).resolves.toBe(2 * each);
    await expect(bookedSizes()).resolves.toEqual([each, each]);
  });

  it("counts grades whose booking was not stored, and books them the next time", async () => {
    await subscribe("p_1", "t_1");
    await seedPeople(["a_1", "a_2", "a_3"], 0);
    const failed = grades().createPending(pendingAt(1, 4), failingOnce(STORES_BOOKING));
    await expect(failed).rejects.toThrow("D1 is down");
    await expect(bookedSizes()).resolves.toEqual([]);

    await seedPeople(["b_1", "b_2"], 2);
    await expect(grades().createPending(pendingAt(2, 4))).resolves.toBe(1);

    await expect(
      d1.client.employeeGradeBatch.findMany({
        orderBy: { createdAt: "asc" },
        select: { createdAt: true, size: true },
      }),
    ).resolves.toEqual([
      { createdAt: dayAt(1), size: 3 },
      { createdAt: dayAt(2), size: 1 },
    ]);
    await expect(gradedPairs()).resolves.toHaveLength(4);
  });

  it(
    "fills the limit of 30 days and never passes it, however joins, reads, failures and cleanups race",
    async () => {
      let run = 0;

      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.record({
              calls: fc.integer({ min: 1, max: 3 }),
              fails: fc.constantFrom(null, null, STORES_GRADES, STORES_BOOKING),
              isJoin: fc.boolean(),
              people: fc.integer({ min: 0, max: 20 }),
              waitDays: fc.integer({ min: 0, max: 20 }),
            }),
            { minLength: 1, maxLength: 6 },
          ),
          fc.integer({ min: 0, max: 25 }),
          async (steps, max) => {
            run += 1;
            await d1.client.signal.deleteMany();
            await d1.client.productQuery.deleteMany();
            await seedCustomer(`t_run_${String(run)}`);
            await subscribe(`p_run_${String(run)}`, `t_run_${String(run)}`);
            const graded: Array<{ count: number; day: number }> = [];
            const usedAt = (day: number) =>
              graded
                .filter(({ day: at }) => at > day - 30)
                .reduce((sum, { count }) => sum + count, 0);
            let day = 0;

            for (const [index, step] of steps.entries()) {
              day += step.waitDays;
              await new SignalRepository(d1.client).deleteWithoutLead(dayAt(day - 30), 1000);
              const names = Array.from(
                { length: step.people },
                (_, person) => `s_${String(run)}_${String(index)}_${String(person)}`,
              );
              const signalIds = await seedPeople(names, day);
              const pending = { ...pendingAt(day, max), ...(!step.isJoin && { signalIds }) };
              const before = await d1.client.signalGrade.count();
              const waiting = step.isJoin
                ? (await d1.client.signal.count()) - before
                : signalIds.length;

              if (step.fails !== null) {
                const failed = grades().createPending(pending, failingOnce(step.fails));
                await expect(failed).rejects.toThrow("D1 is down");
              }

              await Promise.all(
                Array.from({ length: step.calls }, async () => grades().createPending(pending)),
              );
              const count = (await d1.client.signalGrade.count()) - before;
              expect(count).toBe(Math.min(waiting, max - usedAt(day)));
              graded.push({ count, day });
              expect(usedAt(day)).toBeLessThanOrEqual(max);
            }
          },
        ),
        { numRuns: 25 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("SignalGradeRepository on D1", () => {
  it("counts a lead for the pace by its first post outside employees' posts, counted or not", async () => {
    await subscribe("p_1", "t_1");
    await subscribeSecondCampaign();
    await seedLinkedSignals(["s_1", "s_2"]);
    await seedSignal(d1.client, "s_employee", { externalId: `comment:1${EMPLOYEE_SIGNAL_ENDING}` });
    const owner = { leadId: "l_1", organizationId: "t_1", productId: "p_1", queryId: "q_1" };
    await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });
    await d1.client.signalGrade.createMany({
      data: ["s_1", "s_2", "s_employee"].flatMap((signalId) =>
        ["p_1", "c_2"].map((campaignId) => ({ ...owner, campaignId, signalId })),
      ),
    });
    const of = (signalId: string, campaignId = "p_1") => ({ campaignId, leadId: "l_1", signalId });

    await expect(grades().markCounted(of("s_employee"), NOW)).resolves.toBe("q_1");
    await expect(grades().markPaced(of("s_employee"), NOW)).resolves.toBeNull();
    await expect(grades().markCounted(of("s_1"), NOW)).resolves.toBeNull();

    const atOnce = await Promise.all(["s_1", "s_2"].map((id) => grades().markPaced(of(id), NOW)));
    expect(atOnce.filter((queryId) => queryId !== null)).toEqual(["q_1"]);
    await expect(grades().markPaced(of("s_1", "c_2"), NOW)).resolves.toBe("q_1");
    await expect(grades().markPaced(of("s_2", "c_2"), NOW)).resolves.toBeNull();

    await grades().unmarkPaced(of("s_1", "c_2"));
    await expect(grades().markPaced(of("s_2", "c_2"), NOW)).resolves.toBe("q_1");
    await expect(grades().markCounted(of("s_2", "c_2"), NOW)).resolves.toBe("q_1");
  });

  it("lists what was never queued, for the query or for one of its campaigns", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedLinkedSignals(["s_1", "s_2"]);
    await grades().createPending(PENDING);
    const queued = await gradeId("p_1", "s_1");

    await grades().markQueued([queued], LATER);

    const unqueued = await grades().listUnqueued({ limit: 10, queryId: "q_1" });
    expect(
      unqueued.map(({ productId, signalId }) => `${productId} ${signalId}`).toSorted(),
    ).toEqual(["p_1 s_2", "p_2 s_1", "p_2 s_2"]);
    await expect(
      grades().listUnqueued({ campaignId: "p_1", limit: 10, queryId: "q_1" }),
    ).resolves.toEqual([
      { campaignId: "p_1", id: await gradeId("p_1", "s_2"), productId: "p_1", signalId: "s_2" },
    ]);
  });

  it("lists one product's unsent grades before the next one's, even when they are newer", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedLinkedSignals(["s_1", "s_2"]);
    await grades().createPending({ ...PENDING, campaignId: "p_2" });
    await grades().createPending({ ...PENDING, campaignId: "p_1", now: LATER });

    const unqueued = await grades().listUnqueued({ limit: 2, queryId: "q_1" });

    expect(unqueued.map(({ productId }) => productId)).toEqual(["p_1", "p_1"]);
  });

  it("releases a queued grade to be sent again, but not one that is graded", async () => {
    await subscribe("p_1", "t_1");
    await seedLinkedSignals(["s_1", "s_2", "s_3"]);
    await grades().createPending(PENDING);
    const [pending, graded, other] = [
      await gradeId("p_1", "s_1"),
      await gradeId("p_1", "s_2"),
      await gradeId("p_1", "s_3"),
    ];
    await grades().markQueued([pending, graded, other], NOW);
    await grades().complete(graded, { gradedAt: NOW });

    await grades().release([pending, graded]);

    await expect(
      d1.client.signalGrade.findMany({ where: { queuedAt: null }, select: { id: true } }),
    ).resolves.toEqual([{ id: pending }]);
  });

  it("releases the grades queued by a given time that are still ungraded", async () => {
    await subscribe("p_1", "t_1");
    await seedLinkedSignals(["s_1", "s_2", "s_3"]);
    await grades().createPending(PENDING);
    const [overdue, graded, recent] = [
      await gradeId("p_1", "s_1"),
      await gradeId("p_1", "s_2"),
      await gradeId("p_1", "s_3"),
    ];
    await grades().markQueued([overdue, graded], NOW);
    await grades().markQueued([recent], LATER);
    await grades().complete(graded, { gradedAt: NOW });

    await grades().releaseOverdue(NOW);

    await expect(
      d1.client.signalGrade.findMany({ where: { queuedAt: null }, select: { id: true } }),
    ).resolves.toEqual([{ id: overdue }]);
  });

  it("completes a grade once, after which it is no longer ungraded", async () => {
    await subscribe("p_1", "t_1");
    await seedLinkedSignals(["s_1", "s_2"]);
    await grades().createPending(PENDING);
    const id = await gradeId("p_1", "s_1");
    const result = {
      gradedAt: NOW,
      fit: 80,
      intent: 90,
      kind: "hiring",
      score: 86,
      whyNow: "Asked today",
    } as const;

    await expect(grades().complete(id, result)).resolves.toBe(true);
    await expect(
      grades().complete(id, { gradedAt: LATER, filterReason: "too late" }),
    ).resolves.toBe(false);

    await expect(d1.client.signalGrade.findUnique({ where: { id } })).resolves.toMatchObject({
      ...result,
      filterReason: null,
    });
    await expect(
      grades().listUngraded({ campaignId: "p_1", productId: "p_1" }, ["s_1", "s_2"]),
    ).resolves.toMatchObject([
      { signalId: "s_2", signal: { id: "s_2", text: "Invented post s_2" } },
    ]);
  });

  it("lists a product's scored grades without a lead until they are linked to one", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedLinkedSignals(["s_1", "s_2", "s_3", "s_4", "s_5"]);
    await grades().createPending(PENDING);
    await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });
    await seedLead(d1.client, "l_2", { organizationId: "t_1", productId: "p_1" });
    const scored = [
      ["p_1", "s_1", 70],
      ["p_1", "s_2", 69],
      ["p_1", "s_3", 90],
      ["p_1", "s_5", 95],
      ["p_2", "s_1", 80],
    ] as const;

    for (const [productId, signalId, score] of scored) {
      await grades().complete(await gradeId(productId, signalId), { gradedAt: NOW, score });
    }

    const wanted = {
      campaignId: "p_1",
      minScore: 70,
      productId: "p_1",
      signalIds: ["s_1", "s_2", "s_3", "s_4"],
    };
    const unlinked = await grades().listUnlinked(wanted);
    expect(unlinked.map(({ score, signal }) => [signal.id, score]).toSorted()).toEqual([
      ["s_1", 70],
      ["s_3", 90],
    ]);

    await grades().linkToLead([await gradeId("p_1", "s_1")], "l_1");
    await grades().linkToLead(
      unlinked.map(({ id }) => id),
      "l_2",
    );

    await expect(grades().listUnlinked(wanted)).resolves.toEqual([]);
    const linked = await grades().listByLeadIds(["l_1", "l_2"]);
    expect(linked.map(({ leadId, signalId }) => [signalId, leadId])).toEqual([
      ["s_3", "l_2"],
      ["s_1", "l_1"],
    ]);
  });

  it("lists passing grades of any product that got no lead in time, oldest first", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    const ids = ["s_1", "s_2", "s_3", "s_4", "s_5", "s_6"];
    await seedLinkedSignals(ids);
    await grades().createPending(PENDING);
    await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });
    const results = [
      ["p_1", "s_1", { gradedAt: LATER, score: 70 }],
      ["p_2", "s_1", { gradedAt: NOW, score: 90 }],
      ["p_1", "s_2", { gradedAt: NOW, score: 69 }],
      ["p_1", "s_3", { gradedAt: NOW, score: 90, leadId: "l_1" }],
      ["p_1", "s_4", { gradedAt: NOW, filterReason: "job_ad" }],
      ["p_1", "s_5", { gradedAt: new Date(LATER.getTime() + 1), score: 90 }],
      ["p_1", "s_6", { gradedAt: new Date(NOW.getTime() - 1), score: 90 }],
    ] as const;

    for (const [productId, signalId, result] of results) {
      await grades().complete(await gradeId(productId, signalId), result);
    }

    const list = async (limit: number) =>
      grades().listWithoutLead({ gradedAfter: NOW, gradedBefore: LATER, limit, minScore: 70 });
    const [older, newer] = [
      { campaignId: "p_2", id: await gradeId("p_2", "s_1"), productId: "p_2", signalId: "s_1" },
      { campaignId: "p_1", id: await gradeId("p_1", "s_1"), productId: "p_1", signalId: "s_1" },
    ];

    await expect(list(10)).resolves.toEqual([older, newer]);
    await expect(list(1)).resolves.toEqual([older]);
  });

  it("counts what a product found, what is graded and what still has to become a lead", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await expect(grades().countByCampaignId({ campaignId: "p_1", minScore: 70 })).resolves.toEqual({
      found: 0,
      graded: 0,
      withoutLead: 0,
    });
    await seedLinkedSignals(["s_1", "s_2", "s_3", "s_4"]);
    await grades().createPending(PENDING);
    await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });

    for (const [signalId, score] of [
      ["s_1", 70],
      ["s_2", 69],
      ["s_3", 90],
    ] as const) {
      await grades().complete(await gradeId("p_1", signalId), { gradedAt: NOW, score });
    }

    await grades().linkToLead([await gradeId("p_1", "s_3")], "l_1");

    await expect(grades().countByCampaignId({ campaignId: "p_1", minScore: 70 })).resolves.toEqual({
      found: 4,
      graded: 3,
      withoutLead: 1,
    });
  });

  it("lists the grades behind the given leads, highest score first", async () => {
    await subscribe("p_1", "t_1");
    await seedLinkedSignals(["s_1", "s_2", "s_3", "s_4"]);
    await grades().createPending(PENDING);

    for (const id of ["l_1", "l_2", "l_other"]) {
      await seedLead(d1.client, id, { organizationId: "t_1", productId: "p_1" });
    }

    const scored = [
      ["s_1", "l_1", undefined],
      ["s_2", "l_1", 75],
      ["s_3", "l_2", 90],
      ["s_4", "l_other", 95],
    ] as const;

    for (const [signalId, leadId, score] of scored) {
      await grades().complete(await gradeId("p_1", signalId), { gradedAt: NOW, leadId, score });
    }

    const listed = await grades().listByLeadIds(["l_1", "l_2"]);

    expect(listed.map(({ signal, score }) => [signal.id, score])).toEqual([
      ["s_3", 90],
      ["s_2", 75],
      ["s_1", null],
    ]);
  });

  it("counts a lead for one post of each campaign, whichever is first, until that is undone", async () => {
    await subscribe("p_1", "t_1");
    await subscribeSecondCampaign();
    await seedLinkedSignals(["s_1", "s_2", "s_3"]);
    const owner = { leadId: "l_1", organizationId: "t_1", productId: "p_1" };
    await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });
    await d1.client.signalGrade.createMany({
      data: [
        { ...owner, campaignId: null, queryId: "q_1", signalId: "s_1" },
        { ...owner, campaignId: "p_1", queryId: "q_1", signalId: "s_2" },
        { ...owner, campaignId: "c_2", queryId: null, signalId: "s_1" },
        { ...owner, campaignId: "c_2", queryId: "q_1", signalId: "s_2" },
        { ...owner, campaignId: "c_2", leadId: null, queryId: "q_1", signalId: "s_3" },
      ],
    });
    const mark = async (campaignId: string, signalId: string) =>
      grades().markCounted({ campaignId, leadId: "l_1", signalId }, NOW);

    const atOnce = await Promise.all([mark("p_1", "s_1"), mark("p_1", "s_2")]);

    expect(atOnce.filter((queryId) => queryId !== null)).toEqual(["q_1"]);
    await expect(mark("c_2", "s_1")).resolves.toBeNull();
    await expect(mark("c_2", "s_3")).resolves.toBeNull();
    await expect(mark("c_2", "s_2")).resolves.toBe("q_1");
    await expect(mark("c_2", "s_2")).resolves.toBeNull();

    await grades().unmarkCounted({ campaignId: "c_2", leadId: "l_1", signalId: "s_2" });

    await expect(mark("p_1", "s_1")).resolves.toBeNull();
    await expect(mark("c_2", "s_2")).resolves.toBe("q_1");
  });

  it("shows each post of a lead once, with the grade of the lead's campaign when it has one", async () => {
    await subscribe("p_1", "t_1");
    await subscribeSecondCampaign();
    await seedLinkedSignals(["s_1", "s_2"]);
    const owner = { organizationId: "t_1", productId: "p_1" };
    await seedLead(d1.client, "l_first", owner, { campaignId: null });
    await seedLead(d1.client, "l_second", owner, { campaignId: "c_2" });
    const graded = [
      ["l_first", null, "s_1", 75],
      ["l_first", "c_2", "s_1", 95],
      ["l_first", "c_2", "s_2", 90],
    ] as const;
    await d1.client.signalGrade.createMany({
      data: graded.map(([leadId, campaignId, signalId, score]) => ({
        ...owner,
        campaignId,
        leadId,
        score,
        signalId,
      })),
    });
    const shownFor = async (leads: Parameters<SignalGradeRepository["listShownByLeads"]>[0]) =>
      (await grades().listShownByLeads(leads)).map((grade) => [
        grade.leadId,
        grade.campaignId,
        grade.signalId,
        grade.score,
      ]);

    await expect(
      shownFor([
        { campaignId: "p_1", id: "l_first" },
        { campaignId: "c_2", id: "l_second" },
      ]),
    ).resolves.toEqual([
      ["l_first", "c_2", "s_2", 90],
      ["l_first", "p_1", "s_1", 75],
    ]);
    await expect(shownFor([{ campaignId: "c_2", id: "l_first" }])).resolves.toEqual([
      ["l_first", "c_2", "s_1", 95],
      ["l_first", "c_2", "s_2", 90],
    ]);
    await expect(shownFor([])).resolves.toEqual([]);
  });

  it("lists the grades filtered for one reason, latest first, until they are weighed again", async () => {
    await subscribe("p_1", "t_1");
    await subscribe("p_2", "t_2");
    await seedLinkedSignals(["s_1", "s_2", "s_3"]);
    await grades().createPending(PENDING);
    const filtered = { filterReason: "like_rejected", score: 60 };

    await grades().complete(await gradeId("p_1", "s_1"), { ...filtered, gradedAt: NOW });
    await grades().complete(await gradeId("p_1", "s_2"), { ...filtered, gradedAt: LATER });
    await grades().complete(await gradeId("p_1", "s_3"), { filterReason: "own", gradedAt: NOW });
    await grades().complete(await gradeId("p_2", "s_1"), { ...filtered, gradedAt: NOW });
    const list = async (limit = 10) => {
      const wanted = { campaignId: "p_1", filterReason: "like_rejected", limit };
      return (await grades().listByFilterReason(wanted)).map(({ signal }) => signal.id);
    };

    await expect(list()).resolves.toEqual(["s_2", "s_1"]);
    await expect(list(1)).resolves.toEqual(["s_2"]);

    const id = await gradeId("p_1", "s_2");
    await grades().reweigh(id, { filterReason: null, score: 80 });

    await expect(list()).resolves.toEqual(["s_1"]);
    await expect(d1.client.signalGrade.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject(
      { filterReason: null, gradedAt: LATER, score: 80 },
    );

    const other = await gradeId("p_1", "s_1");
    await grades().clearFilterReason(other, 61);
    await expect(list()).resolves.toEqual(["s_1"]);
    await grades().clearFilterReason(other, 60);
    await expect(list()).resolves.toEqual([]);
  });

  it("names the search that found a signal for a product", async () => {
    await subscribe("p_1", "t_1");
    await seedLinkedSignals(["s_1"]);
    await grades().createPending(PENDING);

    await expect(grades().findQueryId("p_1", "s_1")).resolves.toBe("q_1");
    await expect(grades().findQueryId("p_2", "s_1")).resolves.toBeNull();
  });

  it("keeps the grades of two campaigns of one product apart", async () => {
    await subscribe("p_1", "t_1");
    await subscribeSecondCampaign();
    await seedLinkedSignals(["s_1", "s_2"]);
    await grades().createPending({ ...PENDING, campaignId: "c_2" });
    await expect(grades().findQueryId("p_1", "s_1")).resolves.toBeNull();
    await expect(grades().findQueryId("c_2", "s_1")).resolves.toBe("q_1");

    await grades().createPending(PENDING);
    const listed = async (campaignId?: string) =>
      (await grades().listUnqueued({ campaignId, limit: 10, queryId: "q_1" }))
        .map((grade) => `${grade.campaignId} ${grade.productId} ${grade.signalId}`)
        .toSorted();
    await expect(listed("c_2")).resolves.toEqual(["c_2 p_1 s_1", "c_2 p_1 s_2"]);
    await expect(listed()).resolves.toHaveLength(4);
    await expect(
      grades().listUngraded({ campaignId: "c_2", productId: "p_1" }, ["s_1"]),
    ).resolves.toMatchObject([{ campaignId: "c_2" }]);

    await grades().complete(await gradeId("c_2", "s_1"), { gradedAt: NOW, score: 90 });
    const unlinked = async (campaignId: string) =>
      grades().listUnlinked({
        campaignId,
        minScore: 70,
        productId: "p_1",
        signalIds: ["s_1", "s_2"],
      });
    await expect(unlinked("c_2")).resolves.toMatchObject([{ campaignId: "c_2", signalId: "s_1" }]);
    await expect(unlinked("p_1")).resolves.toEqual([]);
  });

  it("leaves the grades of a paused campaign out of what to queue until it is resumed", async () => {
    await subscribe("p_1", "t_1");
    await subscribeSecondCampaign();
    await seedLinkedSignals(["s_1", "s_2"]);
    await grades().createPending(PENDING);
    const queue = async (limit: number) =>
      (await grades().listUnqueued({ limit, queryId: "q_1" })).map(({ campaignId }) => campaignId);
    const setStatus = async (status: "active" | "paused") =>
      d1.client.campaign.update({ where: { id: "c_2" }, data: { status } });

    await setStatus("paused");
    await expect(queue(2)).resolves.toEqual(["p_1", "p_1"]);
    await expect(queue(10)).resolves.toEqual(["p_1", "p_1"]);

    await setStatus("active");
    await expect(queue(10)).resolves.toEqual(["c_2", "c_2", "p_1", "p_1"]);
  });

  it("counts a grade that names no campaign as one of the first campaign", async () => {
    await subscribe("p_1", "t_1");
    await subscribeSecondCampaign();
    await seedLinkedSignals(["s_1"]);
    await d1.client.signalGrade.create({
      data: { id: "g_1", organizationId: "t_1", productId: "p_1", queryId: "q_1", signalId: "s_1" },
    });
    const pending = { campaignId: "p_1", id: "g_1", productId: "p_1", signalId: "s_1" };
    const lists = async (campaignId: string) => {
      const unqueued = await grades().listUnqueued({ campaignId, limit: 10, queryId: "q_1" });
      const ungraded = await grades().listUngraded({ campaignId, productId: "p_1" }, ["s_1"]);
      return [
        unqueued,
        ungraded.map(({ id }) => id),
        await grades().findQueryId(campaignId, "s_1"),
      ];
    };

    await expect(lists("p_1")).resolves.toEqual([[pending], ["g_1"], "q_1"]);
    await expect(lists("c_2")).resolves.toEqual([[], [], null]);

    await grades().complete("g_1", { gradedAt: NOW, score: 90 });
    const unlinked = async (campaignId: string) =>
      grades().listUnlinked({ campaignId, minScore: 70, productId: "p_1", signalIds: ["s_1"] });
    await expect(unlinked("p_1")).resolves.toMatchObject([{ id: "g_1" }]);
    await expect(unlinked("c_2")).resolves.toEqual([]);
  });

  it("looks the grades of a few posts up by the post, not by what is still missing", async () => {
    const signalIds = Array.from({ length: 20 }, (_, index) => `s_${String(index)}`);
    const plans = await readPlans(d1, async () => {
      const ids = { campaignId: "p_1", productId: "p_1" };
      await grades().listUngraded(ids, signalIds);
      await grades().listUnlinked({ ...ids, minScore: 70, signalIds });
    });
    const steps = plans.flat().filter((step) => step.includes("signal_grade"));

    expect(steps.length).toBeGreaterThanOrEqual(2);
    for (const step of steps) {
      expect(step).toMatch(/^SEARCH .+signalId=\?/);
    }
  });

  describe("of the people behind a like", () => {
    const wanted = { campaignId: "p_1", minFit: 85, postedAfter: POSTED_AT, raisedIntent: 70 };
    const like = "reaction:1:kim:employee";
    const other = {
      ...REACTION,
      externalId: "comment:2",
      parentUrl: "https://linkedin.com/posts/2",
    };

    async function seedGrade(
      signalId: string,
      signal: Partial<Prisma.SignalUncheckedCreateInput>,
      grade: Partial<Prisma.SignalGradeUncheckedCreateInput> = {},
    ): Promise<void> {
      await seedSignal(d1.client, signalId, { postedAt: POSTED_AT, ...signal });
      await d1.client.signalGrade.create({
        data: {
          campaignId: "p_1",
          fit: 85,
          gradedAt: NOW,
          id: `g_${signalId}`,
          intent: 20,
          organizationId: "t_1",
          productId: "p_1",
          score: 34,
          signalId,
          ...grade,
        },
      });
    }

    async function found(signalIds: readonly string[]): Promise<string[]> {
      const listed = await grades().listWithSecondAction({ ...wanted, signalIds });
      return listed.map(({ signal }) => signal.id).toSorted();
    }

    async function leadOf(signalId: string): Promise<string | null> {
      const where = { id: `g_${signalId}` };
      return (await d1.client.signalGrade.findUniqueOrThrow({ where })).leadId;
    }

    beforeEach(async () => {
      await subscribe("p_1", "t_1");
      await subscribeSecondCampaign();
    });

    it.each([
      ["a comment on another post", {}, {}],
      ["a comment under their public address", { authorProfileUrl: PUBLIC_URL }, {}],
      [
        "a post of theirs, known by only one address",
        { authorMemberUrl: null, externalId: "7", kind: "asking", parentUrl: null },
        {},
      ],
      ["a like of the company page", { externalId: "reaction:2:kim" }, {}],
      [
        "a like under another employee's post",
        {
          externalId: "reaction:2:kim:employee",
          text: "Reacted to a post by Bo of Orbit\n\nThe post: Two",
        },
        {},
      ],
      [
        "a comment under another post of the same employee",
        { externalId: "comment:2:employee", text: REACTION.text },
        {},
      ],
      ["an action graded before grades named a campaign", {}, { campaignId: null }],
    ] as const)("finds the like by either action when they also did: %s", async (...row) => {
      const [, signal, grade] = row;
      await seedGrade("s_like", { ...REACTION, externalId: like });
      await seedGrade("s_other", { ...other, ...signal }, { fit: 40, ...grade });

      await expect(found(["s_like"])).resolves.toEqual(["s_like"]);
      await expect(found(["s_other"])).resolves.toEqual(["s_like"]);
    });

    it.each([
      ["a comment on the same post", { parentUrl: REACTION.parentUrl }, {}],
      [
        "a like of another post of the same employee",
        {
          externalId: "reaction:2:kim:employee",
          text: "Reacted to a post by Ada of Orbit\n\nThe post: Two",
        },
        {},
      ],
      ["something too old", { postedAt: new Date(POSTED_AT.getTime() - 1) }, {}],
      ["something a free filter set aside", {}, { filterReason: "excluded_word", score: null }],
      ["something graded for another campaign", {}, { campaignId: "c_2" }],
      [
        "nothing, and somebody else did",
        { authorMemberUrl: `${MEMBER_URL}2`, authorProfileUrl: `${PUBLIC_URL}2` },
        {},
      ],
    ] as const)("does not find the like when they also did: %s", async (_case, signal, grade) => {
      await seedGrade("s_like", { ...REACTION, externalId: like });
      await seedGrade("s_other", { ...other, ...signal }, { fit: 40, ...grade });

      await expect(found(["s_like", "s_other"])).resolves.toEqual([]);
    });

    it("finds only likes of a competitor's posts with a strong fit that still wait for something", async () => {
      await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });
      const likes = [
        ["s_weak", "reaction:3:kim", {}, { fit: 84 }],
        ["s_own", "reaction:4:kim:own:p_1", { kind: "engaging_own" }, {}],
        ["s_old", "reaction:5:kim", { postedAt: new Date(POSTED_AT.getTime() - 1) }, {}],
        ["s_lead", "reaction:6:kim", {}, { leadId: "l_1" }],
        ["s_raised", "reaction:7:kim", {}, { intent: 70, leadId: "l_1" }],
        ["s_waiting", "reaction:8:kim", {}, { intent: 70, score: 70 }],
      ] as const;

      for (const [id, externalId, signal, grade] of likes) {
        const parentUrl = `https://linkedin.com/posts/${id}`;
        await seedGrade(id, { ...REACTION, externalId, parentUrl, ...signal }, grade);
      }

      await expect(found(["s_weak"])).resolves.toEqual(["s_raised", "s_waiting"]);
    });

    it("raises a like only while it has no lead", async () => {
      await seedLead(d1.client, "l_1", { organizationId: "t_1", productId: "p_1" });
      await seedGrade("s_like", { ...REACTION, externalId: like });
      const raised = { filterReason: null, gradedAt: LATER, intent: 70, score: 70 };
      const stored = async () =>
        d1.client.signalGrade.findUniqueOrThrow({ where: { id: "g_s_like" } });

      await grades().raise("g_s_like", raised);
      await expect(stored()).resolves.toMatchObject({ ...raised, fit: 85 });

      await grades().linkToLead(["g_s_like"], "l_1");
      await grades().raise("g_s_like", {
        filterReason: "like_rejected",
        gradedAt: NOW,
        intent: 70,
        score: 62,
      });
      await expect(stored()).resolves.toMatchObject(raised);
    });

    it("links what else the person did to the lead of the like, and nothing that has or gets its own", async () => {
      const owner = { organizationId: "t_1", productId: "p_1" };
      await seedLead(d1.client, "l_1", owner);
      await seedLead(d1.client, "l_2", owner);
      await seedGrade("s_like", { ...REACTION, externalId: like }, { intent: 70, leadId: "l_1" });
      await seedGrade("s_comment", other);
      await seedGrade("s_linked", { ...other, externalId: "comment:3" }, { leadId: "l_2" });
      await seedGrade("s_same", { ...REACTION, externalId: "comment:4" });
      await seedGrade("s_below", { ...other, externalId: "comment:5" }, { score: 69 });
      await seedGrade("s_passing", { ...other, externalId: "comment:6" }, { score: 70 });
      const link = async (signalIds: string[]) =>
        grades().linkSecondActions({
          campaignId: "p_1",
          minScore: 70,
          postedAfter: POSTED_AT,
          signalIds,
        });

      await link(["s_comment"]);
      await expect(leadOf("s_comment")).resolves.toBeNull();

      await link(["s_like"]);
      await expect(
        Promise.all(["s_comment", "s_below", "s_linked", "s_same", "s_passing"].map(leadOf)),
      ).resolves.toEqual(["l_1", "l_1", "l_2", null, null]);
    });

    it("looks people up by their addresses and grades by the post", async () => {
      const input = { ...wanted, minScore: 70, signalIds: ["s_1", "s_2"] };
      const plans = [
        ...(await readPlans(d1, async () => grades().listWithSecondAction(input))),
        ...(await readPlans(d1, async () => grades().linkSecondActions(input), "UPDATE")),
      ];

      const steps = plans.flat();
      const ofGrades = steps.filter((step) => /^S\w+ [ro]g /.test(step));

      expect(plans).toHaveLength(2);
      expect(ofGrades).toHaveLength(4);
      expect(ofGrades.filter((step) => !step.endsWith("(signalId=?)"))).toEqual([]);
      expect(steps.filter((step) => /^SCAN (?!i |linked)/.test(step))).toEqual([]);
    });
  });

  it("deletes old grades without a lead, but not the one behind a lead's best signal", async () => {
    for (const productId of ["p_low", "p_late", "p_ungraded", "p_lead", "p_unlinked"]) {
      await seedCustomer(`t_${productId}`);
      await subscribe(productId, `t_${productId}`);
    }

    await seedLinkedSignals(["s_1", "s_2"]);
    await grades().createPending(PENDING);
    await seedLead(d1.client, "l_1", { organizationId: "t_p_lead", productId: "p_lead" });
    await seedLead(
      d1.client,
      "l_2",
      { organizationId: "t_p_unlinked", productId: "p_unlinked" },
      { topSignalId: "s_1" },
    );
    await grades().complete(await gradeId("p_low", "s_1"), { gradedAt: NOW, score: 10 });
    await grades().complete(await gradeId("p_low", "s_2"), { gradedAt: NOW, score: 10 });
    await grades().complete(await gradeId("p_late", "s_1"), { gradedAt: LATER, score: 10 });
    await grades().complete(await gradeId("p_lead", "s_1"), { gradedAt: NOW, leadId: "l_1" });
    await grades().complete(await gradeId("p_unlinked", "s_1"), { gradedAt: NOW, score: 90 });
    const before = await gradedPairs();

    await expect(grades().deleteWithoutLead(LATER, 1)).resolves.toBe(1);
    await expect(grades().deleteWithoutLead(LATER, 10)).resolves.toBe(1);

    await expect(gradedPairs()).resolves.toEqual(
      before.filter((pair) => !pair.startsWith("p_low ")),
    );
  });
});
