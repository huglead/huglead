import type { SignalQuerySpec } from "@huglead/storage-values";
import { SignalQuerySpecSchema } from "@huglead/storage-values";
import type { Prisma, SignalQuery as SignalQueryRow } from "@prisma/client";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  SignalQueryRepository,
  type SignalQueryCreate,
} from "../../src/repositories/signal-query.repository.js";
import {
  seedOrganization,
  seedProduct,
  seedQuery,
  seedSubscription,
} from "../helpers/d1-fixtures.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();
const PROPERTY_TIMEOUT_MS = 60_000;
const MINUTE_MS = 60_000;
const WEEK_MINUTES = 10_080;

const DUE_AT = new Date("2026-06-01T00:00:00.000Z");
const NOW = new Date("2026-06-01T12:00:00.000Z");
const LATER = new Date("2026-06-01T15:00:00.000Z");

const spec: fc.Arbitrary<SignalQuerySpec> = fc.oneof(
  fc.record({
    type: fc.constant("phrase" as const),
    phrase: fc
      .string({ unit: "binary", minLength: 1, maxLength: 60 })
      .map((phrase) => ` ${phrase}\n`)
      .filter((phrase) => SignalQuerySpecSchema.safeParse({ type: "phrase", phrase }).success),
  }),
  fc.record({
    type: fc.constant("competitor" as const),
    domain: fc.domain(),
    linkedinUrl: fc.webUrl(),
  }),
  fc.record({
    type: fc.constant("followers" as const),
    domain: fc.domain(),
    xHandle: fc.stringMatching(/^\w+$/),
  }),
);

function queries(): SignalQueryRepository {
  return new SignalQueryRepository(d1.client);
}

function queryInput(data: Partial<SignalQueryCreate> = {}): SignalQueryCreate {
  return {
    fingerprint: "reddit:asking:crm",
    intervalMinutes: 180,
    kind: "asking",
    nextRunAt: DUE_AT,
    source: "reddit",
    spec: { type: "phrase", phrase: "crm" },
    ...data,
  };
}

async function stored(id: string): Promise<SignalQueryRow> {
  return d1.client.signalQuery.findUniqueOrThrow({ where: { id } });
}

function idsOf(rows: readonly { id: string }[]): string[] {
  return rows.map(({ id }) => id);
}

describe("SignalQueryRepository.createIfAbsent on D1", () => {
  it("creates one query per fingerprint and reports only the first call as created", async () => {
    const first = await queries().createIfAbsent(queryInput());
    const second = await queries().createIfAbsent(queryInput({ intervalMinutes: 60 }));

    expect(first).toMatchObject({
      created: true,
      query: { ...queryInput(), status: "active", runCount: 0 },
    });
    expect(second).toEqual({ created: false, query: first.query });
    await expect(queries().findById(first.query.id)).resolves.toEqual(first.query);
    await expect(queries().findById("q_none")).resolves.toBeNull();
  });

  it(
    "stores and reads back every spec as written, with a trimmed phrase",
    async () => {
      let run = 0;

      await fc.assert(
        fc.asyncProperty(spec, async (written) => {
          run += 1;
          const { query } = await queries().createIfAbsent(
            queryInput({ fingerprint: `reddit:asking:${String(run)}`, spec: written }),
          );

          const trimmed =
            written.type === "phrase" ? { ...written, phrase: written.phrase.trim() } : written;
          expect(query.spec).toEqual(trimmed);
          await expect(stored(query.id)).resolves.toMatchObject({ spec: trimmed });
        }),
        { numRuns: 40 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("refuses a spec it could not read back, before anything is stored", async () => {
    const tooLong = queryInput({ spec: { type: "phrase", phrase: "a".repeat(201) } });

    await expect(queries().createIfAbsent(tooLong)).rejects.toThrow("signal_query.spec");
    await expect(
      queries().listDue({ now: NOW, sources: [tooLong.source], limit: 10, untouchedSince: NOW }),
    ).resolves.toEqual([]);
  });

  it("names the spec column when it holds something else", async () => {
    await seedQuery(d1.client, "q_1", { spec: { type: "phrase" } });

    await expect(queries().findById("q_1")).rejects.toThrow("signal_query.spec");
  });
});

describe("SignalQueryRepository scheduling on D1", () => {
  it("lets exactly one of two claims from the same nextRunAt win, and gives a claim back", async () => {
    const { query } = await queries().createIfAbsent(queryInput());

    const claims = await Promise.all([
      queries().moveNextRun(query.id, query.nextRunAt, LATER),
      queries().moveNextRun(query.id, query.nextRunAt, LATER),
    ]);

    expect(claims.toSorted()).toEqual([false, true]);
    await expect(stored(query.id)).resolves.toMatchObject({ nextRunAt: LATER });
    await expect(queries().moveNextRun(query.id, LATER, DUE_AT)).resolves.toBe(true);
    await expect(stored(query.id)).resolves.toMatchObject({ nextRunAt: DUE_AT });
  });

  it("never moves the next run of a stopped query", async () => {
    await seedQuery(d1.client, "q_1", { status: "stopped", nextRunAt: DUE_AT });

    await expect(queries().moveNextRun("q_1", DUE_AT, LATER)).resolves.toBe(false);
  });

  it("lists due queries of the given sources, oldest first, without those a provider runs", async () => {
    await seedQuery(d1.client, "q_now", { nextRunAt: NOW });
    await seedQuery(d1.client, "q_oldest", { nextRunAt: DUE_AT, source: "web" });
    await seedQuery(d1.client, "q_later", { nextRunAt: LATER });
    await seedQuery(d1.client, "q_stopped", { nextRunAt: DUE_AT, status: "stopped" });
    await seedQuery(d1.client, "q_monitor", { nextRunAt: DUE_AT, externalMonitorId: "m_1" });
    await seedQuery(d1.client, "q_x", { nextRunAt: DUE_AT, source: "x" });

    const wanted = { now: NOW, sources: ["reddit", "web"], untouchedSince: NOW } as const;
    const due = await queries().listDue({ ...wanted, limit: 10 });
    const first = await queries().listDue({ ...wanted, limit: 1 });

    expect(idsOf(due)).toEqual(["q_oldest", "q_now"]);
    expect(idsOf(first)).toEqual(["q_oldest"]);
  });

  it("leaves a read of people or jobs due until its product and campaign have been still for long enough", async () => {
    const people = {
      type: "people",
      event: "job_change",
      titles: [],
      industries: [],
      companySizes: [],
      locations: [],
    } as const;
    const jobs = { type: "jobs", search: "buyer", location: null } as const;
    const justAfter = new Date(DUE_AT.getTime() + 1);

    for (const [productId, productChangedAt, campaignChangedAt] of [
      ["p_still", DUE_AT, DUE_AT],
      ["p_touched", justAfter, DUE_AT],
      ["p_retargeted", DUE_AT, justAfter],
    ] as const) {
      const organizationId = `t_${productId}`;
      await seedOrganization(d1.client, organizationId);
      await seedProduct(d1.client, productId, organizationId, { updatedAt: productChangedAt });
      await d1.client.campaign.update({
        where: { id: productId },
        data: { updatedAt: campaignChangedAt },
      });

      for (const [name, spec] of [
        ["people", { ...people, productId }],
        ["jobs", { ...jobs, productId }],
        ["phrase", { type: "phrase", phrase: "crm" }],
      ] as const) {
        const queryId = `${productId}_${name}`;
        await seedQuery(d1.client, queryId, { spec });
        await d1.client.productQuery.create({
          data: { campaignId: productId, organizationId, productId, queryId },
        });
      }
    }

    await seedQuery(d1.client, "gone_people", { spec: { ...people, productId: "p_gone" } });

    const due = await queries().listDue({
      now: NOW,
      sources: ["reddit"],
      limit: 10,
      untouchedSince: DUE_AT,
    });

    expect(idsOf(due).toSorted()).toEqual([
      "gone_people",
      "p_retargeted_phrase",
      "p_still_jobs",
      "p_still_people",
      "p_still_phrase",
      "p_touched_phrase",
    ]);
  });

  it("runs no query when no source is given", async () => {
    d1.resetStatements();

    await expect(
      queries().listDue({ now: NOW, sources: [], limit: 10, untouchedSince: NOW }),
    ).resolves.toEqual([]);
    expect(d1.statements).toEqual([]);
  });
});

describe("SignalQueryRepository.syncStatuses on D1", () => {
  async function seedWatched(
    id: string,
    data: Partial<Prisma.SignalQueryUncheckedCreateInput>,
  ): Promise<void> {
    await seedQuery(d1.client, id, { status: "stopped", ...data });
    await d1.client.productQuery.create({
      data: { campaignId: "p_1", organizationId: "t_1", productId: "p_1", queryId: id },
    });
  }

  async function seedCampaign(): Promise<void> {
    await seedOrganization(d1.client, "t_1");
    await seedSubscription(d1.client, "t_1");
    await seedProduct(d1.client, "p_1", "t_1");
  }

  it("brings a query back an interval after its last read, or at once when it cannot wait", async () => {
    const readAt = new Date("2026-05-30T07:03:09.007Z");
    const returnsAt = new Date("2026-06-06T07:03:09.007Z");
    const claimedUntil = new Date("2026-06-08T11:00:00.000Z");
    const weekly = { intervalMinutes: WEEK_MINUTES, updatedAt: DUE_AT };
    await seedCampaign();
    await seedWatched("q_read", { ...weekly, lastRunAt: readAt, nextRunAt: DUE_AT });
    await seedWatched("q_overdue", {
      ...weekly,
      lastRunAt: new Date("2026-05-25T11:59:59.999Z"),
      nextRunAt: DUE_AT,
    });
    await seedWatched("q_never", { ...weekly, lastRunAt: null, nextRunAt: claimedUntil });
    await seedWatched("q_claimed", {
      ...weekly,
      lastRunAt: new Date("2026-05-20T00:00:00.000Z"),
      nextRunAt: claimedUntil,
    });
    const read = { ...weekly, lastRunAt: readAt, nextRunAt: claimedUntil };
    await seedWatched("q_funding", { ...read, source: "web", kind: "funding" });
    await seedWatched("q_openings", { ...read, source: "web", kind: "hiring" });
    await seedWatched("q_page_followers", {
      ...read,
      source: "linkedin",
      kind: "engaging_own",
      spec: {
        type: "own_page_followers",
        productId: "p_1",
        linkedinUrl: "https://linkedin.com/company/orbit",
      },
    });

    await expect(queries().syncStatuses({ now: NOW, previewEndsAfter: NOW })).resolves.toEqual({
      activated: 7,
      stopped: 0,
    });

    const back = await d1.client.signalQuery.findMany();
    expect(Object.fromEntries(back.map(({ id, nextRunAt }) => [id, nextRunAt]))).toEqual({
      q_read: returnsAt,
      q_overdue: NOW,
      q_never: NOW,
      q_claimed: NOW,
      q_funding: returnsAt,
      q_openings: NOW,
      q_page_followers: NOW,
    });
    expect(
      back.filter(({ status, updatedAt }) => status !== "active" || updatedAt <= DUE_AT),
    ).toEqual([]);
  });

  it(
    "stores a time to the millisecond that the query is due at and can be claimed from",
    async () => {
      await seedCampaign();
      await seedWatched("q_1", {});

      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 2 * WEEK_MINUTES * MINUTE_MS }),
          fc.integer({ min: 1, max: 2 * WEEK_MINUTES }),
          async (msAgo, intervalMinutes) => {
            const lastRunAt = new Date(NOW.getTime() - msAgo);
            const nextRead = lastRunAt.getTime() + intervalMinutes * MINUTE_MS;
            const expected = new Date(Math.max(NOW.getTime(), nextRead));
            await d1.client.signalQuery.update({
              where: { id: "q_1" },
              data: { intervalMinutes, lastRunAt, nextRunAt: DUE_AT, status: "stopped" },
            });
            await queries().syncStatuses({ now: NOW, previewEndsAfter: NOW });

            const dueAt = async (now: Date) =>
              queries().listDue({ now, sources: ["reddit"], limit: 1, untouchedSince: NOW });
            await expect(dueAt(new Date(expected.getTime() - 1))).resolves.toEqual([]);
            await expect(dueAt(expected)).resolves.toMatchObject([{ nextRunAt: expected }]);
            await expect(queries().moveNextRun("q_1", expected, DUE_AT)).resolves.toBe(true);
          },
        ),
        { numRuns: 40 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it("stops queries without a live subscriber and makes them due again once they have one", async () => {
    for (const name of ["live", "dropped"]) {
      const organizationId = `t_${name}`;
      const productId = `p_${name}`;
      const link = { campaignId: productId, organizationId, productId, queryId: `q_${name}` };
      await seedOrganization(d1.client, organizationId);
      await seedSubscription(d1.client, organizationId);
      await seedProduct(d1.client, link.productId, link.organizationId);
      await seedQuery(d1.client, link.queryId, { nextRunAt: LATER });
      await d1.client.productQuery.create({ data: link });
    }

    await expect(queries().syncStatuses({ now: NOW, previewEndsAfter: NOW })).resolves.toEqual({
      activated: 0,
      stopped: 0,
    });

    const dropped = { campaignId_queryId: { campaignId: "p_dropped", queryId: "q_dropped" } };
    await d1.client.productQuery.update({ where: dropped, data: { droppedAt: NOW } });
    d1.resetStatements();

    await expect(queries().syncStatuses({ now: NOW, previewEndsAfter: NOW })).resolves.toEqual({
      activated: 0,
      stopped: 1,
    });
    expect(d1.statements).toHaveLength(2);
    await expect(stored("q_live")).resolves.toMatchObject({ status: "active", nextRunAt: LATER });
    await expect(stored("q_dropped")).resolves.toMatchObject({ status: "stopped" });

    await d1.client.productQuery.update({ where: dropped, data: { droppedAt: null } });

    await expect(queries().syncStatuses({ now: NOW, previewEndsAfter: NOW })).resolves.toEqual({
      activated: 1,
      stopped: 0,
    });
    await expect(stored("q_dropped")).resolves.toMatchObject({ status: "active", nextRunAt: NOW });
  });

  it("makes an active query that never ran due again, and no other", async () => {
    await seedQuery(d1.client, "q_new", { nextRunAt: LATER });
    await seedQuery(d1.client, "q_ran", { nextRunAt: LATER, runCount: 1 });
    await seedQuery(d1.client, "q_stopped", { nextRunAt: LATER, status: "stopped" });

    for (const id of ["q_new", "q_ran", "q_stopped"]) {
      await queries().makeDueIfNeverRun(id, NOW);
    }

    await expect(stored("q_new")).resolves.toMatchObject({ nextRunAt: NOW });
    await expect(stored("q_ran")).resolves.toMatchObject({ nextRunAt: LATER });
    await expect(stored("q_stopped")).resolves.toMatchObject({ nextRunAt: LATER });
  });

  it("activates a stopped query once and leaves an active one alone", async () => {
    await seedQuery(d1.client, "q_1", { status: "stopped", nextRunAt: DUE_AT });

    await expect(queries().activateIfStopped("q_1", NOW)).resolves.toBe(true);
    await expect(queries().activateIfStopped("q_1", LATER)).resolves.toBe(false);
    await expect(stored("q_1")).resolves.toMatchObject({ status: "active", nextRunAt: NOW });
  });

  it("starts a query over only while it still holds the cursor that was seen", async () => {
    await seedQuery(d1.client, "q_1", { cursor: "seen", nextRunAt: LATER });

    await expect(queries().startOver("q_1", "older", NOW)).resolves.toBe(false);
    await expect(stored("q_1")).resolves.toMatchObject({ cursor: "seen", nextRunAt: LATER });
    await expect(queries().startOver("q_1", "seen", NOW)).resolves.toBe(true);
    await expect(stored("q_1")).resolves.toMatchObject({ cursor: null, nextRunAt: NOW });
  });
});

describe("SignalQueryRepository.listByFingerprints on D1", () => {
  it("lists the queries with one of the fingerprints", async () => {
    for (const id of ["q_1", "q_2", "q_3"]) {
      await seedQuery(d1.client, id, { fingerprint: `x:engaging:${id}` });
    }

    const found = await queries().listByFingerprints(["x:engaging:q_1", "x:engaging:q_3", "none"]);
    expect(idsOf(found).toSorted()).toEqual(["q_1", "q_3"]);
    await expect(queries().listByFingerprints([])).resolves.toEqual([]);
  });
});

describe("SignalQueryRepository.listByOrganization on D1", () => {
  it("lists what any campaign of the organization still searches for on the source", async () => {
    await seedOrganization(d1.client, "t_1");
    await seedOrganization(d1.client, "t_2");
    await seedProduct(d1.client, "p_1", "t_1");
    await seedProduct(d1.client, "p_2", "t_2");
    await d1.client.campaign.create({
      data: { id: "c_2", name: "Second", organizationId: "t_1", productId: "p_1" },
    });

    for (const [queryId, data] of [
      ["q_first", { campaignId: "p_1", organizationId: "t_1", productId: "p_1" }],
      ["q_second", { campaignId: "c_2", organizationId: "t_1", productId: "p_1" }],
      ["q_dropped", { campaignId: "p_1", organizationId: "t_1", productId: "p_1", droppedAt: NOW }],
      ["q_foreign", { campaignId: "p_2", organizationId: "t_2", productId: "p_2" }],
      ["q_reddit", { campaignId: "p_1", organizationId: "t_1", productId: "p_1" }],
    ] as const) {
      await seedQuery(d1.client, queryId, { source: queryId === "q_reddit" ? "reddit" : "x" });
      await d1.client.productQuery.create({ data: { ...data, queryId } });
    }

    expect(idsOf(await queries().listByOrganization("t_1", "x")).toSorted()).toEqual([
      "q_first",
      "q_second",
    ]);
  });
});

describe("SignalQueryRepository.listActiveByTerms on D1", () => {
  it("lists the source's active phrase searches holding any term, most leads first", async () => {
    const longDomain = `${"long-".repeat(12)}name.example`;
    await seedQuery(d1.client, "q_few", { fingerprint: "reddit:asking:crm small", leadCount: 1 });
    await seedQuery(d1.client, "q_many", { fingerprint: "reddit:asking:c++ help", leadCount: 9 });
    await seedQuery(d1.client, "q_long", {
      fingerprint: `reddit:engaging:${longDomain}`,
      leadCount: 5,
    });
    await seedQuery(d1.client, "q_none", { fingerprint: "reddit:asking:c# help", leadCount: 20 });
    await seedQuery(d1.client, "q_x", { fingerprint: "x:asking:crm", source: "x", leadCount: 20 });
    await seedQuery(d1.client, "q_stopped", {
      fingerprint: "reddit:asking:crm",
      status: "stopped",
      leadCount: 20,
    });
    await seedQuery(d1.client, "q_own", {
      fingerprint: "reddit:asking:own_posts crm",
      leadCount: 20,
      spec: { type: "own_posts", productId: "crm", linkedinUrl: "https://linkedin.com/in/crm" },
    });
    const unknown = Array.from({ length: 150 }, (_, index) => `absent${String(index)}`);
    const terms = [...unknown, "crm", "c++", "%", longDomain];

    const all = await queries().listActiveByTerms({ source: "reddit", terms, limit: 10 });
    const best = await queries().listActiveByTerms({ source: "reddit", terms, limit: 2 });

    expect(idsOf(all)).toEqual(["q_many", "q_long", "q_few"]);
    expect(idsOf(best)).toEqual(["q_many", "q_long"]);
    await expect(
      queries().listActiveByTerms({ source: "reddit", terms: [], limit: 10 }),
    ).resolves.toEqual([]);
  });
});

describe("SignalQueryRepository monitors on D1", () => {
  it("sets a monitor id only while there is none and clears only the id it was given", async () => {
    await seedQuery(d1.client, "q_1");

    await expect(queries().setExternalMonitorId("q_1", "m_1")).resolves.toBe(true);
    await expect(queries().setExternalMonitorId("q_1", "m_2")).resolves.toBe(false);
    await expect(queries().clearExternalMonitorId("q_1", "m_2")).resolves.toBe(false);
    await expect(stored("q_1")).resolves.toMatchObject({ externalMonitorId: "m_1" });
    await expect(queries().clearExternalMonitorId("q_1", "m_1")).resolves.toBe(true);
    await expect(stored("q_1")).resolves.toMatchObject({ externalMonitorId: null });
  });

  it("lists the active queries of one source, with or without a monitor", async () => {
    await seedQuery(d1.client, "q_monitor", { source: "web", externalMonitorId: "m_1" });
    await seedQuery(d1.client, "q_plain", { source: "web" });
    await seedQuery(d1.client, "q_stopped", { source: "web", status: "stopped" });
    await seedQuery(d1.client, "q_reddit");

    expect(idsOf(await queries().listActiveBySource("web")).toSorted()).toEqual([
      "q_monitor",
      "q_plain",
    ]);
  });

  it("lists stopped queries that still have a monitor, up to the limit", async () => {
    const at = (day: number) => new Date(Date.UTC(2026, 4, day));
    const monitored = { status: "stopped", externalMonitorId: "m" } as const;
    await seedQuery(d1.client, "q_b", { ...monitored, updatedAt: at(2) });
    await seedQuery(d1.client, "q_a", { ...monitored, updatedAt: at(1) });
    await seedQuery(d1.client, "q_c", { ...monitored, updatedAt: at(3) });
    await seedQuery(d1.client, "q_clean", { status: "stopped", updatedAt: at(1) });
    await seedQuery(d1.client, "q_active", { externalMonitorId: "m", updatedAt: at(1) });

    expect(idsOf(await queries().listStoppedWithMonitor(2))).toEqual(["q_a", "q_b"]);
  });

  it("lists the stopped queries of the given sources only, so others cannot fill the limit", async () => {
    const monitored = { status: "stopped", externalMonitorId: "m" } as const;
    await seedQuery(d1.client, "q_x", { ...monitored, source: "x" });
    await seedQuery(d1.client, "q_linkedin", { ...monitored, source: "linkedin" });

    expect(idsOf(await queries().listStoppedWithMonitor(1, ["linkedin"]))).toEqual(["q_linkedin"]);
    await expect(queries().listStoppedWithMonitor(1, [])).resolves.toEqual([]);
  });
});

describe("SignalQueryRepository.postponeMonitorStops on D1", () => {
  it("moves stopped queries behind the others and leaves an active one alone", async () => {
    const monitored = { externalMonitorId: "m", updatedAt: DUE_AT };
    await seedQuery(d1.client, "q_first", { ...monitored, status: "stopped" });
    await seedQuery(d1.client, "q_second", { ...monitored, status: "stopped", updatedAt: NOW });
    await seedQuery(d1.client, "q_active", monitored);

    await queries().postponeMonitorStops(["q_first", "q_active"]);

    expect(idsOf(await queries().listStoppedWithMonitor(2))).toEqual(["q_second", "q_first"]);
    await expect(stored("q_active")).resolves.toMatchObject({ updatedAt: DUE_AT });
  });
});

describe("SignalQueryRepository pace on D1", () => {
  it("gives runs that finish together one count each, so each decides from its own", async () => {
    await seedQuery(d1.client, "q_1", { runCount: 3, runsSinceLead: 1 });
    const run = { cursor: null, newSignals: 0, startedAt: NOW };
    d1.resetStatements();

    const completed = await Promise.all(
      Array.from({ length: 6 }, () => queries().completeRun("q_1", run)),
    );

    expect(
      completed
        .map(({ runCount, runsSinceLead }) => ({ runCount, runsSinceLead }))
        .toSorted((left, right) => left.runCount - right.runCount),
    ).toEqual(
      Array.from({ length: 6 }, (_, index) => ({
        runCount: 4 + index,
        runsSinceLead: 2 + index,
      })),
    );
    expect(d1.statements).toHaveLength(6);
  });

  it("moves an interval only from the value it was decided on, and leaves the next run", async () => {
    await seedQuery(d1.client, "q_1", { intervalMinutes: 360, nextRunAt: DUE_AT });

    const moves = await Promise.all([
      queries().moveInterval("q_1", 360, 180),
      queries().moveInterval("q_1", 360, 180),
    ]);

    expect(moves.toSorted()).toEqual([false, true]);
    await expect(stored("q_1")).resolves.toMatchObject({
      intervalMinutes: 180,
      nextRunAt: DUE_AT,
    });
  });
});

describe("SignalQueryRepository counters on D1", () => {
  it("counts a partial run without calling it the last one", async () => {
    await seedQuery(d1.client, "q_1", { cursor: "c_0", failureCount: 1 });
    const partial = { cursor: null, isPartial: true, newSignals: 3, startedAt: NOW };

    await queries().completeRun("q_1", partial);
    await expect(stored("q_1")).resolves.toMatchObject({
      cursor: null,
      failureCount: 0,
      lastRunAt: null,
      runCount: 1,
      signalCount: 3,
    });

    await queries().completeRun("q_1", { cursor: null, newSignals: 0, startedAt: DUE_AT });
    await queries().completeRun("q_1", partial);
    await expect(stored("q_1")).resolves.toMatchObject({ lastRunAt: DUE_AT, runCount: 3 });
  });

  it("counts the signals of a run aside, and leaves the search's place and pace alone", async () => {
    await seedQuery(d1.client, "q_1", {
      cursor: "c_0",
      failureCount: 1,
      lastRunAt: DUE_AT,
      runCount: 4,
      runsSinceLead: 2,
    });

    await queries().setEmployeesListed("q_1", { employeesListedAt: NOW, employerName: "Orbit" });
    await queries().setEmployeesListed("q_1", { employeesListedAt: LATER, employerName: null });
    const aside = { cursor: "c_1", isAside: true, newSignals: 3, startedAt: NOW };
    await queries().completeRun("q_1", { ...aside, employeesReadAt: DUE_AT });
    await queries().completeRun("q_1", { ...aside, newSignals: 0 });

    await expect(stored("q_1")).resolves.toMatchObject({
      cursor: "c_0",
      employeesListedAt: LATER,
      employeesReadAt: DUE_AT,
      employerName: "Orbit",
      failureCount: 1,
      lastRunAt: DUE_AT,
      runCount: 4,
      runsSinceLead: 2,
      signalCount: 3,
    });
  });

  it("knows what LinkedIn calls the competitors of one campaign, by their pages", async () => {
    await seedOrganization(d1.client, "t_1");
    await seedProduct(d1.client, "p_1", "t_1");
    const page = (name: string) => `https://linkedin.com/company/${name}`;

    for (const [id, name, employerName] of [
      ["q_1", "orbit", "Orbit Labs"],
      ["q_2", "kestrel", null],
      ["q_3", "nova", "Nova"],
    ] as const) {
      const spec = { type: "competitor", domain: `${name}.example`, linkedinUrl: page(name) };
      await seedQuery(d1.client, id, { employerName, spec });
    }

    const owner = { campaignId: "p_1", organizationId: "t_1", productId: "p_1" };
    await d1.client.productQuery.createMany({
      data: ["q_1", "q_2"].map((queryId) => ({ ...owner, queryId })),
    });

    await expect(queries().listEmployerNames("p_1")).resolves.toEqual(
      new Map([[page("orbit"), "Orbit Labs"]]),
    );
    await expect(queries().listEmployerNames("p_2")).resolves.toEqual(new Map());
  });

  it("counts failures in a row, finished runs and leads", async () => {
    await seedQuery(d1.client, "q_1", { cursor: "c_0" });

    await queries().recordFailure("q_1");
    await queries().recordFailure("q_1");
    await expect(stored("q_1")).resolves.toMatchObject({
      cursor: "c_0",
      failureCount: 2,
      lastRunAt: null,
      runCount: 0,
    });

    await queries().completeRun("q_1", { cursor: "c_1", newSignals: 3, startedAt: DUE_AT });
    await queries().completeRun("q_1", { cursor: null, newSignals: 4, startedAt: NOW });
    await expect(stored("q_1")).resolves.toMatchObject({
      cursor: null,
      failureCount: 0,
      lastRunAt: NOW,
      runCount: 2,
      runsSinceLead: 2,
      signalCount: 7,
    });

    await queries().recordLead("q_1", LATER);
    await expect(stored("q_1")).resolves.toMatchObject({
      lastLeadAt: LATER,
      leadCount: 1,
      runCount: 2,
      runsSinceLead: 0,
    });
  });
});
