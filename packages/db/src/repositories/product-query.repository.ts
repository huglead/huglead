import {
  CampaignStatus,
  type ProductQueryOrigin,
  SignalSourceSchema,
} from "@huglead/storage-values";
import type { ProductQuery } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { countChunked } from "../d1-columns.js";
import { payingSubscriberSql } from "./live-subscriber.js";
import {
  type CampaignIds,
  CampaignIdsRowSchema,
  campaignOfGradeSql,
  campaignOfLeadSql,
} from "./of-campaign.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";
import type { SignalQuery } from "./signal-query.repository.js";
import { toSignalQuery } from "./signal-query.repository.js";

export type ProductQueryWithQuery = Omit<ProductQuery, "campaignId"> & {
  campaignId: string;
  query: SignalQuery;
};

interface SubscribeInput {
  campaignId: string;
  now: Date;
  origin: ProductQueryOrigin;
  productId: string;
  queryId: string;
  organizationId: string;
}

interface DropInput {
  campaignId: string;
  leadCount?: number;
  now: Date;
  queryId: string;
}

interface RecordGradesInput {
  campaignId: string;
  graded: number;
  leads: number;
  now: Date;
  queryId: string;
}

interface StartedSearchInput {
  campaignId?: string;
  startedAfter: Date;
  organizationId: string;
}

const BuyerSearchRowSchema = z.object({
  campaignId: z.string(),
  gradedCount: z.number(),
  leadCount: z.number(),
  progress: z.enum(["not_run", "grading", "finished"]),
  queryId: z.string(),
  source: SignalSourceSchema,
});

export type BuyerSearch = z.infer<typeof BuyerSearchRowSchema>;

export interface DeadSearchLimits {
  gradeOverdueBefore: Date;
  noLeadSince: Date;
  sourceRanSince: Date;
}

interface ListWithDeadInput {
  limit: number;
  limits: DeadSearchLimits;
}

interface ClaimDeadInput {
  campaignId: string;
  claimedAt: Date;
  limits: DeadSearchLimits;
  now: Date;
}

interface ListWithRejectedInput {
  limit: number;
  minRejected: number;
}

interface RejectedSearchInput {
  campaignId: string;
  minRejected: number;
}

interface DropRejectedInput extends RejectedSearchInput {
  now: Date;
  queryIds: readonly string[];
}

const RejectedCountRowSchema = z.object({ queryId: z.string(), rejected: z.number() });
const CompetitorCountRowSchema = z.object({ domain: z.string(), leads: z.number() });
const ShownCountRowSchema = z.object({ leadCount: z.number(), queryId: z.string() });

interface DropClaimedInput {
  campaignId: string;
  claimedAt: Date;
  now: Date;
  queryIds: readonly string[];
}

interface WantAgainInput {
  addedAt: Date;
  campaignId: string;
  queryIds: readonly string[];
}

const ofReadyProductSql = Prisma.sql`EXISTS (
  SELECT 1 FROM "product" p WHERE p."id" = pq."productId" AND p."status" = 'ready'
)`;

const lastSignOfLifeSql = Prisma.sql`max(
  pq."subscribedAt", coalesce(pq."lastLeadAt", pq."subscribedAt")
)`;

const isPhraseSql = Prisma.sql`json_extract(q."spec", '$.type') = 'phrase'`;

function canFindLeadsSql({
  gradeOverdueBefore,
  noLeadSince,
  sourceRanSince,
}: DeadSearchLimits): Prisma.Sql {
  return Prisma.sql`(
    ${payingSubscriberSql}
    AND ${ofReadyProductSql}
    AND EXISTS (
      SELECT 1 FROM "signal_query" q
      WHERE q."id" = pq."queryId" AND q."source" IN (
        SELECT ran."source" FROM "signal_query" ran WHERE ran."lastRunAt" >= ${sourceRanSince}
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM "signal_grade" g
      WHERE ${campaignOfGradeSql} = pq."campaignId" AND g."queryId" = pq."queryId"
        AND g."gradedAt" IS NULL
        AND g."createdAt" BETWEEN ${noLeadSince} AND ${gradeOverdueBefore}
    )
  )`;
}

function isDeadSql(limits: DeadSearchLimits): Prisma.Sql {
  return Prisma.sql`(
    ${lastSignOfLifeSql} <= ${limits.noLeadSince}
    AND EXISTS (SELECT 1 FROM "signal_query" q WHERE q."id" = pq."queryId" AND ${isPhraseSql})
    AND ${canFindLeadsSql(limits)}
  )`;
}

function decidedLeadsSql(ofSearch: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    "lead" l CROSS JOIN "signal_grade" g
    WHERE ${ofSearch}
      AND l."status" IN ('contacted', 'replied', 'meeting', 'won', 'rejected')
      AND g."productId" = l."productId" AND g."signalId" = l."topSignalId"
      AND ${campaignOfGradeSql} = ${campaignOfLeadSql}
  `;
}

const countedQueryIdSql = Prisma.sql`(
  SELECT g."queryId" FROM "signal_grade" g
  WHERE g."leadId" = l."id" AND ${campaignOfGradeSql} = ${campaignOfLeadSql}
    AND g."countedAt" IS NOT NULL
)`;

function ofCampaignSql(campaignId: string): Prisma.Sql {
  return Prisma.sql`
    l."organizationId" = (SELECT c."organizationId" FROM "campaign" c WHERE c."id" = ${campaignId})
    AND ${campaignOfLeadSql} = ${campaignId}
  `;
}

function hiddenLeadsSql(ofLeads: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT ${campaignOfLeadSql} AS "campaignId", ${countedQueryIdSql} AS "queryId", count(*) AS "hidden"
    FROM "lead" l
    WHERE ${ofLeads} AND l."status" = 'hidden'
    GROUP BY 1, 2
  `;
}

function shownLeadsSql(hidden: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`max(0, pq."leadCount" - coalesce(${hidden}, 0))`;
}

const isTurnedDownSql = Prisma.sql`(l."status" = 'rejected' AND l."sentChannel" IS NULL AND NOT EXISTS (
  SELECT 1 FROM "lead_event" e
  WHERE e."leadId" = l."id" AND e."type" IN ('contacted', 'replied', 'meeting', 'won')
))`;

function foundOnlyRejectedSql(minRejected: number): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT count(*) FROM ${decidedLeadsSql(Prisma.sql`
      l."organizationId" = pq."organizationId" AND ${campaignOfLeadSql} = pq."campaignId"
      AND g."queryId" = pq."queryId"
    `)}
    HAVING count(*) FILTER (
        WHERE ${isTurnedDownSql} AND l."statusChangedAt" >= pq."subscribedAt"
      ) >= ${minRejected}
      AND count(*) FILTER (WHERE NOT ${isTurnedDownSql}) = 0
  )`;
}

function isReplaceableSql(minRejected: number): Prisma.Sql {
  return Prisma.sql`(
    pq."leadCount" > 0
    AND ${payingSubscriberSql}
    AND ${ofReadyProductSql}
    AND EXISTS (SELECT 1 FROM "signal_query" q WHERE q."id" = pq."queryId" AND ${isPhraseSql})
    AND ${foundOnlyRejectedSql(minRejected)}
  )`;
}

export interface ProductQueryDelegate {
  count(args: { where: Prisma.ProductQueryWhereInput }): Promise<number>;
  findMany(args: {
    where: { campaignId: string };
    include: { query: true };
    orderBy: { createdAt: "asc" };
  }): Promise<Prisma.ProductQueryGetPayload<{ include: { query: true } }>[]>;
  updateMany(args: {
    where: Prisma.ProductQueryWhereInput;
    data: Prisma.ProductQueryUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface ProductQueryRepositoryParams {
  productQuery: ProductQueryDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

export class ProductQueryRepository {
  public constructor(private readonly prisma: ProductQueryRepositoryParams) {}

  public async subscribe(
    { campaignId, now, origin, productId, queryId, organizationId }: SubscribeInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const subscribed = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "product_query" (
        "id", "organizationId", "productId", "campaignId", "queryId", "origin", "subscribedAt",
        "createdAt", "updatedAt"
      )
      VALUES (
        ${crypto.randomUUID()}, ${organizationId}, ${productId}, ${campaignId}, ${queryId},
        ${origin}, ${now}, ${now}, ${now}
      )
      ON CONFLICT ("campaignId", "queryId") DO UPDATE SET
        "droppedAt" = NULL,
        "origin" = excluded."origin",
        "subscribedAt" = excluded."subscribedAt",
        "updatedAt" = excluded."updatedAt"
      WHERE "product_query"."droppedAt" IS NOT NULL
    `);

    return subscribed > 0;
  }

  public async drop(
    { campaignId, leadCount, now, queryId }: DropInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    if (leadCount === undefined) {
      const { count } = await tx.productQuery.updateMany({
        where: { campaignId, queryId, droppedAt: null },
        data: { droppedAt: now },
      });

      return count > 0;
    }

    const hidden = Prisma.sql`(
      SELECT h."hidden" FROM (${hiddenLeadsSql(ofCampaignSql(campaignId))}) h
      WHERE h."queryId" = pq."queryId"
    )`;
    const dropped = await tx.$executeRaw(Prisma.sql`
      UPDATE "product_query" AS pq SET "droppedAt" = ${now}, "updatedAt" = ${now}
      WHERE pq."campaignId" = ${campaignId} AND pq."queryId" = ${queryId}
        AND pq."droppedAt" IS NULL AND ${shownLeadsSql(hidden)} = ${leadCount}
    `);

    return dropped > 0;
  }

  public async wantAgain(
    { addedAt, campaignId, queryIds }: WantAgainInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await countChunked(queryIds, async (chunk) => {
      const { count } = await tx.productQuery.updateMany({
        where: { campaignId, queryId: { in: chunk }, droppedAt: { lt: addedAt } },
        data: { subscribedAt: addedAt },
      });

      return count;
    });
  }

  public async hasStartedForReadyProduct(
    { campaignId, startedAfter, organizationId }: StartedSearchInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const started = await tx.productQuery.count({
      where: {
        campaignId,
        organizationId,
        droppedAt: null,
        createdAt: { gt: startedAfter },
        campaign: { status: CampaignStatus.active },
        product: { status: "ready" },
      },
    });

    return started > 0;
  }

  public async listBuyerSearches(
    organizationId: string,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<BuyerSearch[]> {
    const searches = await tx.$queryRaw(Prisma.sql`
      SELECT pq."campaignId", pq."gradedCount", ${shownLeadsSql(Prisma.sql`h."hidden"`)} AS "leadCount",
        pq."queryId", q."source",
        CASE
          WHEN q."lastRunAt" IS NULL THEN 'not_run'
          WHEN EXISTS (
            SELECT 1 FROM "signal_grade" g
            WHERE ${campaignOfGradeSql} = pq."campaignId" AND g."queryId" = pq."queryId"
              AND g."gradedAt" IS NULL
          ) THEN 'grading'
          ELSE 'finished'
        END AS "progress"
      FROM "product_query" pq
      JOIN "signal_query" q ON q."id" = pq."queryId"
      LEFT JOIN (${hiddenLeadsSql(Prisma.sql`l."organizationId" = ${organizationId}`)}) h
        ON h."campaignId" = pq."campaignId" AND h."queryId" = pq."queryId"
      WHERE pq."organizationId" = ${organizationId}
        AND ${payingSubscriberSql}
        AND ${ofReadyProductSql}
        AND q."source" <> 'web'
        AND ${isPhraseSql}
    `);

    return parseRawRows("listBuyerSearches", BuyerSearchRowSchema, searches);
  }

  public async listCampaignsWithDead(
    { limit, limits }: ListWithDeadInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<CampaignIds[]> {
    const campaigns = await tx.$queryRaw(Prisma.sql`
      SELECT pq."campaignId", pq."productId" FROM "product_query" pq
      WHERE ${isDeadSql(limits)}
      GROUP BY pq."campaignId", pq."productId"
      ORDER BY min(${lastSignOfLifeSql}) ASC
      LIMIT ${limit}
    `);

    return parseRawRows("listCampaignsWithDead", CampaignIdsRowSchema, campaigns);
  }

  public async claimDead(
    { campaignId, claimedAt, limits, now }: ClaimDeadInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const claimed = await tx.$queryRaw(Prisma.sql`
      UPDATE "product_query" AS pq SET "subscribedAt" = ${claimedAt}, "updatedAt" = ${now}
      WHERE pq."campaignId" = ${campaignId} AND ${isDeadSql(limits)}
      RETURNING "queryId" AS "id"
    `);

    return parseRawRows("claimDead", IdRowSchema, claimed).map(({ id }) => id);
  }

  public async dropClaimed(
    { campaignId, claimedAt, now, queryIds }: DropClaimedInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await countChunked(queryIds, async (chunk) => {
      const { count } = await tx.productQuery.updateMany({
        where: {
          campaignId,
          queryId: { in: chunk },
          droppedAt: null,
          subscribedAt: claimedAt,
          OR: [{ lastLeadAt: null }, { lastLeadAt: { lt: claimedAt } }],
        },
        data: { droppedAt: now },
      });

      return count;
    });
  }

  public async listCampaignsWithRejected(
    { limit, minRejected }: ListWithRejectedInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<CampaignIds[]> {
    const campaigns = await tx.$queryRaw(Prisma.sql`
      SELECT DISTINCT pq."campaignId", pq."productId" FROM "product_query" pq
      WHERE ${isReplaceableSql(minRejected)}
      LIMIT ${limit}
    `);

    return parseRawRows("listCampaignsWithRejected", CampaignIdsRowSchema, campaigns);
  }

  public async listRejectedIds(
    { campaignId, minRejected }: RejectedSearchInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const searches = await tx.$queryRaw(Prisma.sql`
      SELECT pq."queryId" AS "id" FROM "product_query" pq
      WHERE pq."campaignId" = ${campaignId} AND ${isReplaceableSql(minRejected)}
    `);

    return parseRawRows("listRejectedIds", IdRowSchema, searches).map(({ id }) => id);
  }

  public async hasOnlyRejected(
    { campaignId, minRejected, queryId }: RejectedSearchInput & { queryId: string },
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const searches = await tx.$queryRaw(Prisma.sql`
      SELECT pq."queryId" AS "id" FROM "product_query" pq
      WHERE pq."campaignId" = ${campaignId} AND pq."queryId" = ${queryId}
        AND ${foundOnlyRejectedSql(minRejected)}
    `);

    return parseRawRows("hasOnlyRejected", IdRowSchema, searches).length > 0;
  }

  public async dropRejected(
    { campaignId, minRejected, now, queryIds }: DropRejectedInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await countChunked(queryIds, async (chunk) =>
      tx.$executeRaw(Prisma.sql`
        UPDATE "product_query" AS pq SET "droppedAt" = ${now}, "updatedAt" = ${now}
        WHERE pq."campaignId" = ${campaignId} AND pq."queryId" IN (${Prisma.join(chunk)})
          AND pq."droppedAt" IS NULL AND ${foundOnlyRejectedSql(minRejected)}
      `),
    );
  }

  public async countRejected(
    { campaignId, organizationId }: Readonly<Record<"campaignId" | "organizationId", string>>,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<Map<string, number>> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT g."queryId", count(*) AS "rejected" FROM ${decidedLeadsSql(Prisma.sql`
        l."organizationId" = ${organizationId} AND ${campaignOfLeadSql} = ${campaignId}
        AND g."queryId" IS NOT NULL AND ${isTurnedDownSql}
      `)}
      GROUP BY g."queryId"
    `);

    return new Map(
      parseRawRows("countRejected", RejectedCountRowSchema, rows).map(({ queryId, rejected }) => [
        queryId,
        rejected,
      ]),
    );
  }

  public async countLeadsByCompetitor(
    organizationId: string,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<Map<string, number>> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT json_extract(q."spec", '$.domain') AS "domain", count(DISTINCT l."id") AS "leads"
      FROM "product_query" pq
      JOIN "signal_query" q ON q."id" = pq."queryId"
        AND json_extract(q."spec", '$.type') IN ('competitor', 'followers')
      LEFT JOIN "signal_grade" g ON g."queryId" = pq."queryId"
        AND ${campaignOfGradeSql} = pq."campaignId" AND g."countedAt" IS NOT NULL
      LEFT JOIN "lead" l ON l."id" = g."leadId" AND l."status" <> 'hidden'
      WHERE pq."organizationId" = ${organizationId} AND pq."droppedAt" IS NULL
      GROUP BY 1
    `);

    return new Map(
      parseRawRows("countLeadsByCompetitor", CompetitorCountRowSchema, rows).map(
        ({ domain, leads }) => [domain, leads],
      ),
    );
  }

  public async restartClocks(
    now: Date,
    limits: DeadSearchLimits,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "product_query" AS pq SET "lastLeadAt" = ${now}, "updatedAt" = ${now}
      WHERE pq."droppedAt" IS NULL AND NOT ${canFindLeadsSql(limits)}
    `);
  }

  public async listSearchedCampaignIds(
    organizationId: string,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const campaigns = await tx.$queryRaw(Prisma.sql`
      SELECT DISTINCT coalesce(pq."campaignId", pq."productId") AS "id" FROM "product_query" pq
      WHERE pq."organizationId" = ${organizationId}
    `);

    return parseRawRows("listSearchedCampaignIds", IdRowSchema, campaigns).map(({ id }) => id);
  }

  public async listByCampaignId(
    campaignId: string,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<ProductQueryWithQuery[]> {
    const [rows, counts] = await Promise.all([
      tx.productQuery.findMany({
        where: { campaignId },
        include: { query: true },
        orderBy: { createdAt: "asc" },
      }),
      tx.$queryRaw(Prisma.sql`
        SELECT pq."queryId", ${shownLeadsSql(Prisma.sql`h."hidden"`)} AS "leadCount"
        FROM (${hiddenLeadsSql(ofCampaignSql(campaignId))}) h
        JOIN "product_query" pq ON pq."campaignId" = ${campaignId} AND pq."queryId" = h."queryId"
      `),
    ]);
    const shown = new Map(
      parseRawRows("listByCampaignId", ShownCountRowSchema, counts).map(
        ({ leadCount, queryId }) => [queryId, leadCount],
      ),
    );

    return rows.map((row) => ({
      ...row,
      campaignId,
      leadCount: shown.get(row.queryId) ?? row.leadCount,
      query: toSignalQuery(row.query),
    }));
  }

  public async recordGrades(
    { campaignId, graded, leads, now, queryId }: RecordGradesInput,
    tx: ProductQueryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.productQuery.updateMany({
      where: { campaignId, queryId },
      data: {
        gradedCount: { increment: graded },
        leadCount: { increment: leads },
        ...(leads > 0 ? { lastLeadAt: now } : {}),
      },
    });
  }
}
