import type { SignalQuerySpec } from "@huglead/storage-values";
import { SignalQuerySpecSchema, SignalSource } from "@huglead/storage-values";
import type { SignalQuery as SignalQueryRow } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { collectChunked, countChunked, decodeJsonColumn } from "../d1-columns.js";
import { liveSubscriber, liveSubscriberSql } from "./live-subscriber.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";

export type SignalQuery = Omit<SignalQueryRow, "spec"> & { spec: SignalQuerySpec };

export type SignalQueryCreate = Pick<
  SignalQuery,
  "fingerprint" | "intervalMinutes" | "kind" | "nextRunAt" | "source" | "spec"
>;

interface CreatedSignalQuery {
  query: SignalQuery;
  created: boolean;
}

interface ActiveByTermsInput {
  source: SignalSource;
  terms: readonly string[];
  limit: number;
}

interface DueInput {
  now: Date;
  sources: readonly SignalSource[];
  limit: number;
  untouchedSince: Date;
}

interface SyncStatusesInput {
  now: Date;
  previewEndsAfter: Date;
}

interface StatusSync {
  activated: number;
  stopped: number;
}

interface CompletedRun {
  cursor: string | null;
  employeesReadAt?: Date;
  isAside?: boolean;
  isPartial?: boolean;
  newSignals: number;
  startedAt: Date;
}

interface EmployeeListing {
  employeesListedAt: Date;
  employerName: string | null;
}

const EmployerNameRowSchema = z.object({ employerName: z.string(), linkedinUrl: z.string() });

const isReadOnReturnSql = Prisma.sql`(
  (q."source" = 'web' AND q."kind" <> 'funding')
  OR json_extract(q."spec", '$.type') = 'own_page_followers'
)`;

const nextReadSql = Prisma.sql`strftime(
  '%Y-%m-%dT%H:%M:%f+00:00', q."lastRunAt", q."intervalMinutes" || ' minutes'
)`;

function eventReadsTouchedAfter(untouchedSince: Date): Prisma.SignalQueryWhereInput {
  const isTouched = { updatedAt: { gt: untouchedSince } };

  return {
    OR: ["people", "jobs"].map((type) => ({ spec: { path: "$.type", equals: type } })),
    products: { some: { OR: [{ product: isTouched }, { campaign: isTouched }] } },
  };
}

export function decodeSpec(value: unknown): SignalQuerySpec {
  return decodeJsonColumn("signal_query.spec", SignalQuerySpecSchema, value);
}

export function toSignalQuery(row: SignalQueryRow): SignalQuery {
  return { ...row, spec: decodeSpec(row.spec) };
}

export interface SignalQueryDelegate {
  findMany(args: {
    where: Prisma.SignalQueryWhereInput;
    orderBy?: Prisma.SignalQueryOrderByWithRelationInput;
    take?: number;
  }): Promise<SignalQueryRow[]>;
  findUnique(args: { where: { id: string } }): Promise<SignalQueryRow | null>;
  findUniqueOrThrow(args: { where: { fingerprint: string } }): Promise<SignalQueryRow>;
  update(args: {
    where: { id: string };
    data: Prisma.SignalQueryUncheckedUpdateInput;
  }): Promise<SignalQueryRow>;
  updateMany(args: {
    where: Prisma.SignalQueryWhereInput;
    data: Prisma.SignalQueryUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface SignalQueryRepositoryParams {
  signalQuery: SignalQueryDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

export class SignalQueryRepository {
  public constructor(private readonly prisma: SignalQueryRepositoryParams) {}

  public async createIfAbsent(
    input: SignalQueryCreate,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<CreatedSignalQuery> {
    const spec = decodeSpec(input.spec);
    const now = new Date();
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "signal_query" (
        "id", "fingerprint", "source", "kind", "spec", "intervalMinutes", "nextRunAt",
        "createdAt", "updatedAt"
      )
      VALUES (
        ${crypto.randomUUID()}, ${input.fingerprint}, ${input.source}, ${input.kind},
        ${JSON.stringify(spec)}, ${input.intervalMinutes}, ${input.nextRunAt}, ${now}, ${now}
      )
      ON CONFLICT DO NOTHING
    `);
    const row = await tx.signalQuery.findUniqueOrThrow({
      where: { fingerprint: input.fingerprint },
    });

    return { query: toSignalQuery(row), created: inserted > 0 };
  }

  public async findById(
    id: string,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery | null> {
    const row = await tx.signalQuery.findUnique({ where: { id } });
    return row === null ? null : toSignalQuery(row);
  }

  public async listActiveByTerms(
    { source, terms, limit }: ActiveByTermsInput,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery[]> {
    const matches = await tx.$queryRaw(Prisma.sql`
      SELECT q."id" FROM "signal_query" q
      WHERE q."status" = 'active' AND q."source" = ${source}
        AND json_extract(q."spec", '$.type') = 'phrase' AND EXISTS (
        SELECT 1 FROM json_each(${JSON.stringify(terms)}) term
        WHERE instr(q."fingerprint", term."value") > 0
      )
      ORDER BY q."leadCount" DESC, q."createdAt" ASC
      LIMIT ${limit}
    `);
    const ids = parseRawRows("listActiveByTerms", IdRowSchema, matches).map(({ id }) => id);
    const rows = await collectChunked(ids, async (chunk) =>
      tx.signalQuery.findMany({ where: { id: { in: chunk } }, orderBy: { createdAt: "asc" } }),
    );

    return rows.toSorted((left, right) => right.leadCount - left.leadCount).map(toSignalQuery);
  }

  public async listDue(
    { now, sources, limit, untouchedSince }: DueInput,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery[]> {
    if (sources.length === 0) {
      return [];
    }

    const rows = await tx.signalQuery.findMany({
      where: {
        status: "active",
        nextRunAt: { lte: now },
        externalMonitorId: null,
        source: { in: [...sources] },
        NOT: eventReadsTouchedAfter(untouchedSince),
      },
      orderBy: { nextRunAt: "asc" },
      take: limit,
    });

    return rows.map(toSignalQuery);
  }

  public async moveNextRun(
    id: string,
    from: Date,
    to: Date,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalQuery.updateMany({
      where: { id, status: "active", nextRunAt: from },
      data: { nextRunAt: to },
    });

    return count > 0;
  }

  public async activateIfStopped(
    id: string,
    nextRunAt: Date,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalQuery.updateMany({
      where: { id, status: "stopped" },
      data: { status: "active", nextRunAt },
    });

    return count > 0;
  }

  public async startOver(
    id: string,
    cursor: string,
    nextRunAt: Date,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalQuery.updateMany({
      where: { id, cursor },
      data: { cursor: null, nextRunAt },
    });

    return count > 0;
  }

  public async makeDueIfNeverRun(
    id: string,
    now: Date,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalQuery.updateMany({
      where: { id, status: "active", runCount: 0 },
      data: { nextRunAt: now },
    });
  }

  public async syncStatuses(
    { now, previewEndsAfter }: SyncStatusesInput,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<StatusSync> {
    const { count: stopped } = await tx.signalQuery.updateMany({
      where: { status: "active", products: { none: liveSubscriber(previewEndsAfter) } },
      data: { status: "stopped" },
    });
    const activated = await tx.$executeRaw(Prisma.sql`
      UPDATE "signal_query" AS q
      SET "status" = 'active', "updatedAt" = ${new Date()}, "nextRunAt" = CASE
        WHEN ${isReadOnReturnSql} THEN ${now}
        ELSE coalesce(max(${now}, ${nextReadSql}), ${now})
      END
      WHERE q."status" = 'stopped' AND EXISTS (
        SELECT 1 FROM "product_query" pq
        WHERE pq."queryId" = q."id" AND ${liveSubscriberSql(previewEndsAfter)}
      )
    `);

    return { activated, stopped };
  }

  public async listActiveBySource(
    source: SignalSource,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery[]> {
    const rows = await tx.signalQuery.findMany({ where: { source, status: "active" } });
    return rows.map(toSignalQuery);
  }

  public async listByFingerprints(
    fingerprints: readonly string[],
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery[]> {
    const rows = await collectChunked(fingerprints, async (chunk) =>
      tx.signalQuery.findMany({ where: { fingerprint: { in: chunk } } }),
    );

    return rows.map(toSignalQuery);
  }

  public async listByOrganization(
    organizationId: string,
    source: SignalSource,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery[]> {
    const rows = await tx.signalQuery.findMany({
      where: { source, products: { some: { organizationId, droppedAt: null } } },
    });

    return rows.map(toSignalQuery);
  }

  public async listStoppedWithMonitor(
    limit: number,
    sources: readonly SignalSource[] = Object.values(SignalSource),
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery[]> {
    if (sources.length === 0) {
      return [];
    }

    const rows = await tx.signalQuery.findMany({
      where: {
        status: "stopped",
        externalMonitorId: { not: null },
        source: { in: [...sources] },
      },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });

    return rows.map(toSignalQuery);
  }

  public async postponeMonitorStops(
    ids: readonly string[],
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await countChunked(ids, async (chunk) => {
      const { count } = await tx.signalQuery.updateMany({
        where: { id: { in: chunk }, status: "stopped" },
        data: { updatedAt: new Date() },
      });

      return count;
    });
  }

  public async setExternalMonitorId(
    id: string,
    externalMonitorId: string,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalQuery.updateMany({
      where: { id, externalMonitorId: null },
      data: { externalMonitorId },
    });

    return count > 0;
  }

  public async clearExternalMonitorId(
    id: string,
    externalMonitorId: string,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalQuery.updateMany({
      where: { id, externalMonitorId },
      data: { externalMonitorId: null },
    });

    return count > 0;
  }

  public async completeRun(
    id: string,
    {
      cursor,
      employeesReadAt,
      isAside = false,
      isPartial = false,
      newSignals,
      startedAt,
    }: CompletedRun,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<SignalQuery> {
    const row = await tx.signalQuery.update({
      where: { id },
      data: {
        signalCount: { increment: newSignals },
        employeesReadAt,
        ...(!isAside && {
          cursor,
          ...(isPartial ? {} : { lastRunAt: startedAt }),
          runCount: { increment: 1 },
          runsSinceLead: { increment: 1 },
          failureCount: 0,
        }),
      },
    });

    return toSignalQuery(row);
  }

  public async setEmployeesListed(
    id: string,
    { employeesListedAt, employerName }: EmployeeListing,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalQuery.updateMany({
      where: { id },
      data: { employeesListedAt, employerName: employerName ?? undefined },
    });
  }

  /** What LinkedIn calls the competitors of a campaign, by the page each is watched on. */
  public async listEmployerNames(
    campaignId: string,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<Map<string, string>> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT json_extract(q."spec", '$.linkedinUrl') AS "linkedinUrl", q."employerName"
      FROM "product_query" pq
      JOIN "signal_query" q ON q."id" = pq."queryId" AND q."employerName" IS NOT NULL
      WHERE pq."campaignId" = ${campaignId}
    `);

    return new Map(
      parseRawRows("listEmployerNames", EmployerNameRowSchema, rows).map(
        ({ employerName, linkedinUrl }) => [linkedinUrl, employerName],
      ),
    );
  }

  public async moveInterval(
    id: string,
    from: number,
    to: number,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalQuery.updateMany({
      where: { id, intervalMinutes: from },
      data: { intervalMinutes: to },
    });

    return count > 0;
  }

  public async recordFailure(
    id: string,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalQuery.updateMany({
      where: { id },
      data: { failureCount: { increment: 1 } },
    });
  }

  public async recordLead(
    id: string,
    now: Date,
    tx: SignalQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalQuery.updateMany({
      where: { id },
      data: { leadCount: { increment: 1 }, lastLeadAt: now, runsSinceLead: 0 },
    });
  }
}
