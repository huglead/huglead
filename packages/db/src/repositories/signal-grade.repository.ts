import { CampaignStatus, type SignalKind } from "@huglead/storage-values";
import type { SignalGrade } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { collectChunked, countChunked } from "../d1-columns.js";
import type { Lead } from "./lead.repository.js";
import { liveSubscriberSql } from "./live-subscriber.js";
import { type CampaignIds, campaignOfGradeSql, ofCampaign } from "./of-campaign.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";
import { EMPLOYEE_SIGNAL_ENDING, type PeopleLimit } from "./signal.repository.js";

export type SignalGradeWithSignal = Prisma.SignalGradeGetPayload<{ include: { signal: true } }>;

export type ScoredGradeWithSignal = SignalGradeWithSignal & { score: number };

export type LeadGrade = SignalGradeWithSignal & Pick<CampaignIds, "campaignId">;

export type PendingGrade = CampaignIds & Pick<SignalGrade, "id" | "signalId">;

export interface SignalGradeResult {
  gradedAt: Date;
  filterReason?: string | null;
  fit?: number;
  intent?: number;
  kind?: SignalKind;
  leadId?: string;
  score?: number;
  whyNow?: string | null;
}

interface ReweighedGrade {
  filterReason: string | null;
  score: number;
}

interface ListFilteredInput {
  campaignId: string;
  filterReason: string;
  limit: number;
}

interface CreatePendingInput {
  campaignId?: string;
  now: Date;
  /** How many people from posts by a competitor's employees each campaign may have graded. */
  peopleLimit: PeopleLimit;
  postedAfter: Date;
  previewEndsAfter: Date;
  queryId: string;
  signalIds?: readonly string[];
}

interface ListUnlinkedInput extends CampaignIds {
  minScore: number;
  signalIds: readonly string[];
}

interface ListWithoutLeadInput {
  gradedAfter: Date;
  gradedBefore: Date;
  limit: number;
  minScore: number;
}

interface ListUnqueuedInput {
  campaignId?: string;
  limit: number;
  queryId: string;
}

interface FoundLeadInput {
  campaignId: string;
  leadId: string;
  signalId: string;
}

interface CountGradesInput {
  campaignId: string;
  minScore: number;
}

const pendingGrade = {
  campaignId: true,
  id: true,
  productId: true,
  signalId: true,
} satisfies Prisma.SignalGradeSelect;

const isUnderEmployeePostSql = Prisma.sql`s."externalId" LIKE ${`%${EMPLOYEE_SIGNAL_ENDING}`}`;

const GradeCountsSchema = z.object({
  found: z.number(),
  graded: z.number(),
  withoutLead: z.number(),
});

const GradeCountsRowsSchema = z.tuple([GradeCountsSchema]);

export type GradeCounts = z.infer<typeof GradeCountsSchema>;

export interface SignalGradeDelegate {
  findMany<T extends Prisma.SignalGradeFindManyArgs>(
    args: Prisma.SelectSubset<T, Prisma.SignalGradeFindManyArgs>,
  ): Promise<Array<Prisma.SignalGradeGetPayload<T>>>;
  updateMany(args: {
    where: Prisma.SignalGradeWhereInput;
    data: Prisma.SignalGradeUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface EmployeeGradeBatchDelegate {
  deleteMany(args: { where: Prisma.EmployeeGradeBatchWhereInput }): Promise<{ count: number }>;
}

export interface SignalGradeRepositoryParams {
  employeeGradeBatch: EmployeeGradeBatchDelegate;
  signalGrade: SignalGradeDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

function scoreOf(grade: SignalGrade): number {
  return grade.score ?? -1;
}

function hasScore(grade: SignalGradeWithSignal): grade is ScoredGradeWithSignal {
  return grade.score !== null;
}

function withCampaign<T extends Pick<SignalGrade, "campaignId" | "productId">>(grade: T) {
  return { ...grade, campaignId: grade.campaignId ?? grade.productId };
}

async function updateByIds(
  ids: readonly string[],
  where: Prisma.SignalGradeWhereInput,
  data: Prisma.SignalGradeUncheckedUpdateManyInput,
  tx: SignalGradeRepositoryParams,
): Promise<void> {
  await countChunked(ids, async (chunk) => {
    const { count } = await tx.signalGrade.updateMany({
      where: { ...where, id: { in: chunk } },
      data,
    });

    return count;
  });
}

export class SignalGradeRepository {
  public constructor(private readonly prisma: SignalGradeRepositoryParams) {}

  public async createPending(
    {
      campaignId,
      now,
      peopleLimit,
      postedAfter,
      previewEndsAfter,
      queryId,
      signalIds,
    }: CreatePendingInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<number> {
    const ofSubscriber =
      campaignId === undefined ? Prisma.empty : Prisma.sql`AND pq."campaignId" = ${campaignId}`;
    const ofSignals =
      signalIds === undefined
        ? Prisma.empty
        : Prisma.sql`AND s."id" IN (SELECT "value" FROM json_each(${JSON.stringify(signalIds)}))`;
    const pendingSql = Prisma.sql`
      FROM "query_signal" qs
      JOIN "signal" s ON s."id" = qs."signalId"
      JOIN "product_query" pq ON pq."queryId" = qs."queryId"
      WHERE qs."queryId" = ${queryId}
        AND s."postedAt" >= ${postedAfter}
        AND ${liveSubscriberSql(previewEndsAfter)}
        AND NOT EXISTS (
          SELECT 1 FROM "signal_grade" g
          WHERE g."campaignId" = pq."campaignId" AND g."signalId" = s."id"
        )
        ${ofSubscriber} ${ofSignals}
    `;
    const [created, ofEmployees] = await Promise.all([
      tx.$executeRaw(Prisma.sql`
        INSERT INTO "signal_grade" (
          "id", "organizationId", "productId", "campaignId", "signalId", "queryId", "createdAt"
        )
        SELECT lower(hex(randomblob(16))), pq."organizationId", pq."productId", pq."campaignId",
          s."id", qs."queryId", ${now}
        ${pendingSql} AND NOT ${isUnderEmployeePostSql}
        ON CONFLICT ("campaignId", "signalId") DO NOTHING
      `),
      this.createPendingOfEmployees(pendingSql, { now, peopleLimit, queryId }, tx),
    ]);

    return created + ofEmployees;
  }

  /**
   * Books the places first, in one statement, and then grades the newest people in them. The people
   * and their grades are deleted after 30 days, while the places they took still count. Asked again
   * for the same people, because their grades could not be stored, it finds the places it booked. A
   * grade is named after its place, so each place holds one, also when two jobs ask at once.
   */
  private async createPendingOfEmployees(
    pendingSql: Prisma.Sql,
    {
      now,
      peopleLimit: { max, since },
      queryId,
    }: Pick<CreatePendingInput, "now" | "peopleLimit" | "queryId">,
    tx: SignalGradeRepositoryParams,
  ): Promise<number> {
    const rows = await tx.$queryRaw(Prisma.sql`
      INSERT INTO "employee_grade_batch" ("id", "campaignId", "queryId", "size", "createdAt")
      SELECT w."id", w."campaignId", ${queryId}, min(w."size", ${max} - w."taken"), ${now}
      FROM (
        SELECT p.*, (
          SELECT coalesce(sum(b."size"), 0) FROM "employee_grade_batch" b
          WHERE b."campaignId" = p."campaignId" AND b."queryId" = ${queryId}
            AND b."createdAt" > ${since} AND b."id" <> p."id"
        ) AS "taken"
        FROM (
          SELECT pq."campaignId", count(*) AS "size",
            pq."campaignId" || ':' || min(s."id") || ':' || max(s."id") || ':' || count(*) AS "id"
          ${pendingSql} AND ${isUnderEmployeePostSql}
          GROUP BY pq."campaignId"
        ) p
      ) w
      WHERE w."taken" < ${max}
      ON CONFLICT ("id") DO UPDATE SET
        "size" = excluded."size",
        "createdAt" = excluded."createdAt"
      RETURNING "id"
    `);
    const booked = parseRawRows("createPendingOfEmployees", IdRowSchema, rows);

    if (booked.length === 0) {
      return 0;
    }

    return tx.$executeRaw(Prisma.sql`
      INSERT INTO "signal_grade" (
        "id", "organizationId", "productId", "campaignId", "signalId", "queryId", "createdAt"
      )
      SELECT b."id" || ':' || w."place", w."organizationId", w."productId", w."campaignId",
        w."signalId", ${queryId}, ${now}
      FROM (
        SELECT pq."organizationId", pq."productId", pq."campaignId", s."id" AS "signalId",
          row_number() OVER (
            PARTITION BY pq."campaignId" ORDER BY s."createdAt" DESC, s."id"
          ) AS "place"
        ${pendingSql} AND ${isUnderEmployeePostSql}
      ) w
      JOIN "employee_grade_batch" b ON b."campaignId" = w."campaignId"
        AND b."id" IN (
          SELECT "value" FROM json_each(${JSON.stringify(booked.map(({ id }) => id))})
        )
      WHERE w."place" <= b."size"
      ON CONFLICT DO NOTHING
    `);
  }

  public async deleteEmployeeBatches(
    createdBefore: Date,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.employeeGradeBatch.deleteMany({ where: { createdAt: { lt: createdBefore } } });
  }

  public async listUnqueued(
    { campaignId, limit, queryId }: ListUnqueuedInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<PendingGrade[]> {
    const grades = await tx.signalGrade.findMany({
      where: {
        ...(campaignId === undefined ? {} : ofCampaign(campaignId)),
        queryId,
        queuedAt: null,
        gradedAt: null,
        NOT: { campaign: { status: CampaignStatus.paused } },
      },
      select: pendingGrade,
      orderBy: [{ productId: "asc" }, { campaignId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take: limit,
    });

    return grades.map(withCampaign);
  }

  public async markQueued(
    ids: readonly string[],
    now: Date,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await updateByIds(ids, {}, { queuedAt: now }, tx);
  }

  public async release(
    ids: readonly string[],
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await updateByIds(ids, { gradedAt: null }, { queuedAt: null }, tx);
  }

  public async releaseOverdue(
    queuedBefore: Date,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalGrade.updateMany({
      where: { gradedAt: null, queuedAt: { lte: queuedBefore } },
      data: { queuedAt: null },
    });
  }

  public async listUngraded(
    { campaignId, productId }: CampaignIds,
    signalIds: readonly string[],
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<SignalGradeWithSignal[]> {
    return collectChunked(signalIds, async (chunk) =>
      tx.signalGrade.findMany({
        where: {
          ...ofCampaign(campaignId),
          productId,
          signalId: { in: chunk },
          gradedAt: null,
        },
        include: { signal: true },
      }),
    );
  }

  public async complete(
    id: string,
    data: SignalGradeResult,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.signalGrade.updateMany({ where: { id, gradedAt: null }, data });
    return count > 0;
  }

  public async reweigh(
    id: string,
    data: ReweighedGrade,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalGrade.updateMany({ where: { id }, data });
  }

  public async listByFilterReason(
    { campaignId, filterReason, limit }: ListFilteredInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<SignalGradeWithSignal[]> {
    return tx.signalGrade.findMany({
      where: { campaignId, filterReason },
      include: { signal: true },
      orderBy: { gradedAt: "desc" },
      take: limit,
    });
  }

  public async findQueryId(
    campaignId: string,
    signalId: string,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<string | null> {
    const [grade] = await tx.signalGrade.findMany({
      where: { ...ofCampaign(campaignId), signalId },
      select: { queryId: true },
      take: 1,
    });

    return grade?.queryId ?? null;
  }

  public async listUnlinked(
    { campaignId, minScore, productId, signalIds }: ListUnlinkedInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<ScoredGradeWithSignal[]> {
    const grades = await collectChunked(signalIds, async (chunk) =>
      tx.signalGrade.findMany({
        where: {
          ...ofCampaign(campaignId),
          productId,
          signalId: { in: chunk },
          score: { gte: minScore },
          leadId: null,
        },
        include: { signal: true },
      }),
    );

    return grades.filter(hasScore);
  }

  public async listWithoutLead(
    { gradedAfter, gradedBefore, limit, minScore }: ListWithoutLeadInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<PendingGrade[]> {
    const grades = await tx.signalGrade.findMany({
      where: {
        gradedAt: { gte: gradedAfter, lte: gradedBefore },
        leadId: null,
        score: { gte: minScore },
      },
      select: pendingGrade,
      orderBy: [{ gradedAt: "asc" }, { id: "asc" }],
      take: limit,
    });

    return grades.map(withCampaign);
  }

  public async countByCampaignId(
    { campaignId, minScore }: CountGradesInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<GradeCounts> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT count(*) AS "found", count(g."gradedAt") AS "graded",
        count(*) FILTER (WHERE g."score" >= ${minScore} AND g."leadId" IS NULL) AS "withoutLead"
      FROM "signal_grade" g
      WHERE g."campaignId" = ${campaignId}
    `);
    const [counts] = GradeCountsRowsSchema.parse(rows);

    return counts;
  }

  public async linkToLead(
    ids: readonly string[],
    leadId: string,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await updateByIds(ids, { leadId: null }, { leadId }, tx);
  }

  /** The search of the first post that counts a lead of a campaign for the customer. */
  public async markCounted(
    found: FoundLeadInput,
    now: Date,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<string | null> {
    return this.markFirst(Prisma.sql`"countedAt"`, found, now, tx);
  }

  public async unmarkCounted(
    { campaignId, leadId, signalId }: FoundLeadInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalGrade.updateMany({
      where: { ...ofCampaign(campaignId), leadId, signalId },
      data: { countedAt: null },
    });
  }

  /**
   * The search of the first post that counts a lead of a campaign for the pace. Posts by employees
   * are not read at that pace, so whoever was found under one may still be the first of a page.
   */
  public async markPaced(
    found: FoundLeadInput,
    now: Date,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<string | null> {
    const isOfPageSql = Prisma.sql`AND NOT EXISTS (
      SELECT 1 FROM "signal" s WHERE s."id" = ${found.signalId} AND ${isUnderEmployeePostSql}
    )`;

    return this.markFirst(Prisma.sql`"pacedAt"`, found, now, tx, isOfPageSql);
  }

  public async unmarkPaced(
    { campaignId, leadId, signalId }: FoundLeadInput,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.signalGrade.updateMany({
      where: { ...ofCampaign(campaignId), leadId, signalId },
      data: { pacedAt: null },
    });
  }

  private async markFirst(
    markSql: Prisma.Sql,
    { campaignId, leadId, signalId }: FoundLeadInput,
    now: Date,
    tx: SignalGradeRepositoryParams,
    onlyIfSql: Prisma.Sql = Prisma.empty,
  ): Promise<string | null> {
    const marked = await tx.$queryRaw(Prisma.sql`
      UPDATE "signal_grade" SET ${markSql} = ${now}
      WHERE "leadId" = ${leadId} AND "signalId" = ${signalId} AND "queryId" IS NOT NULL
        AND coalesce("campaignId", "productId") = ${campaignId}
        AND NOT EXISTS (
          SELECT 1 FROM "signal_grade" g
          WHERE g."leadId" = ${leadId} AND ${campaignOfGradeSql} = ${campaignId}
            AND g.${markSql} IS NOT NULL
        ) ${onlyIfSql}
      RETURNING "queryId" AS "id"
    `);

    return parseRawRows("markFirst", IdRowSchema, marked)[0]?.id ?? null;
  }

  public async listByLeadIds(
    leadIds: readonly string[],
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<LeadGrade[]> {
    const grades = await collectChunked(leadIds, async (chunk) =>
      tx.signalGrade.findMany({
        where: { leadId: { in: chunk } },
        include: { signal: true },
      }),
    );

    return grades.map(withCampaign).toSorted((left, right) => scoreOf(right) - scoreOf(left));
  }

  public async listShownByLeads(
    leads: ReadonlyArray<Pick<Lead, "campaignId" | "id">>,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<LeadGrade[]> {
    const grades = await this.listByLeadIds(
      leads.map(({ id }) => id),
      tx,
    );
    const places = new Set(leads.map(({ campaignId, id }) => `${id} ${campaignId}`));
    const isOfLead = ({ campaignId, leadId }: LeadGrade) =>
      places.has(`${String(leadId)} ${campaignId}`);
    const byPost = Map.groupBy(grades, ({ leadId, signalId }) => `${String(leadId)} ${signalId}`);
    const shown = new Set(
      Array.from(byPost.values(), (ofPost) => ofPost.find(isOfLead) ?? ofPost[0]),
    );

    return grades.filter((grade) => shown.has(grade));
  }

  public async deleteWithoutLead(
    gradedBefore: Date,
    limit: number,
    tx: SignalGradeRepositoryParams = this.prisma,
  ): Promise<number> {
    const deleted = await tx.$queryRaw(Prisma.sql`
      DELETE FROM "signal_grade" WHERE "id" IN (
        SELECT g."id" FROM "signal_grade" g
        WHERE g."gradedAt" < ${gradedBefore}
          AND +g."leadId" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "lead" l
            WHERE l."topSignalId" = g."signalId" AND l."productId" = g."productId"
          )
        ORDER BY g."gradedAt" ASC
        LIMIT ${limit}
      )
      RETURNING "id"
    `);

    return parseRawRows("deleteWithoutLead", IdRowSchema, deleted).length;
  }
}
