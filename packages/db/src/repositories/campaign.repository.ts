import type { BuyingEvent, MessageMode } from "@huglead/storage-values";
import {
  BuyingEventSchema,
  CampaignStatus,
  ProductQueryOrigin,
  ProductStatus,
} from "@huglead/storage-values";
import type { Campaign as CampaignRow } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { decodeJsonColumn, decodeSentLists, decodeStringList } from "../d1-columns.js";
import { payingSearchingOrganization } from "./live-subscriber.js";
import { type Product, toProduct } from "./product.repository.js";
import { isNewVersion, nextUpdatedAt, type SeenRow } from "./row-lock.js";

const stringListColumns = [
  "exclusions",
  "keywords",
  "keywordSuggestions",
  "painPoints",
  "targetCompanySizes",
  "targetCompanyTypes",
  "targetIndustries",
  "targetLocations",
  "targetTitles",
] as const;

const settingColumns = [
  ...stringListColumns,
  "campaignGoal",
  "icp",
  "messageMode",
  "tone",
  "trackedEvents",
  "voice",
] as const;

const writtenColumns = [...settingColumns, "name", "status"] as const;

type StringListColumn = (typeof stringListColumns)[number];

interface CampaignJsonColumns extends Record<StringListColumn, string[]> {
  trackedEvents: BuyingEvent[] | null;
}

export type Campaign = Omit<CampaignRow, keyof CampaignJsonColumns> & CampaignJsonColumns;

export type CampaignSettings = Pick<Campaign, (typeof settingColumns)[number]>;

export type CampaignChanges = Partial<CampaignSettings & Pick<Campaign, "name">>;

export type CampaignUpdate = CampaignChanges & Partial<Pick<Campaign, "status">>;

export type CampaignProduct = CampaignSettings &
  Product & {
    campaignId: string;
    rows: { campaign: Campaign; product: Product };
  };

const columnsOutsideVersion: ReadonlySet<string> = new Set<keyof CampaignUpdate>([
  "keywordSuggestions",
  "messageMode",
  "status",
]);

const TrackedEventsSchema = z.array(BuyingEventSchema).nullable();

function decodeListColumn(column: StringListColumn, value: unknown): string[] {
  return decodeStringList(`campaign.${column}`, value);
}

function toCampaign(row: CampaignRow): Campaign {
  return {
    ...row,
    exclusions: decodeListColumn("exclusions", row.exclusions),
    keywords: decodeListColumn("keywords", row.keywords),
    keywordSuggestions: decodeListColumn("keywordSuggestions", row.keywordSuggestions),
    painPoints: decodeListColumn("painPoints", row.painPoints),
    targetCompanySizes: decodeListColumn("targetCompanySizes", row.targetCompanySizes),
    targetCompanyTypes: decodeListColumn("targetCompanyTypes", row.targetCompanyTypes),
    targetIndustries: decodeListColumn("targetIndustries", row.targetIndustries),
    targetLocations: decodeListColumn("targetLocations", row.targetLocations),
    targetTitles: decodeListColumn("targetTitles", row.targetTitles),
    trackedEvents: decodeJsonColumn(
      "campaign.trackedEvents",
      TrackedEventsSchema,
      row.trackedEvents,
    ),
  };
}

function toUpdateData(data: CampaignUpdate): Prisma.CampaignUncheckedUpdateManyInput {
  const { trackedEvents } = data;

  return {
    ...data,
    ...decodeSentLists(stringListColumns, data, decodeListColumn),
    trackedEvents: trackedEvents === null ? Prisma.DbNull : trackedEvents,
    ...(isNewVersion(data, columnsOutsideVersion) ? { version: { increment: 1 } } : {}),
  };
}

function combinedStatus(product: Product, campaign: Campaign): ProductStatus {
  if (product.status !== ProductStatus.ready) {
    return product.status;
  }

  return campaign.status === CampaignStatus.active ? ProductStatus.ready : ProductStatus.paused;
}

export function productOfCampaign(product: Product, campaign: Campaign): CampaignProduct {
  return {
    ...campaign,
    ...product,
    campaignId: campaign.id,
    rows: { campaign, product },
    status: combinedStatus(product, campaign),
    updatedAt: campaign.updatedAt > product.updatedAt ? campaign.updatedAt : product.updatedAt,
    version: campaign.version + product.version,
  };
}

const withProduct = { product: true } satisfies Prisma.CampaignInclude;

interface CampaignConditions {
  product?: SeenRow;
  version?: number;
}

interface ProgressConditions extends CampaignConditions {
  product: SeenRow;
}

interface NameConditions {
  otherNames: readonly string[];
  product: Required<SeenRow>;
}

interface NamedUpdate {
  conditions: NameConditions;
  data: CampaignUpdate;
  productStatus?: ProductStatus;
  updatedAt: Date;
}

type CopiedSetting =
  "campaignGoal" | "messageMode" | "painPoints" | "tone" | "trackedEvents" | "voice";

export type NewCampaign = Omit<CampaignSettings, CopiedSetting> & Pick<Campaign, "name">;

export interface CampaignRoom {
  activeLimit: number | null;
  limit: number | null;
  otherNames: readonly string[];
}

interface WithoutOldPlanInput {
  plannedBefore: Date;
  unchangedSince: Date;
}

function valuesOf(source: CampaignUpdate, changed: CampaignUpdate): CampaignUpdate {
  const values: CampaignUpdate = {};
  const keep = <Column extends keyof CampaignUpdate>(column: Column): void => {
    values[column] = source[column];
  };

  for (const column of writtenColumns) {
    if (changed[column] !== undefined) {
      keep(column);
    }
  }

  return values;
}

function assignmentsSql(values: CampaignUpdate): Prisma.Sql {
  return Prisma.join(
    Object.entries(values).map(
      ([column, value]) =>
        Prisma.sql`${Prisma.raw(`"${column}"`)} = ${Array.isArray(value) ? JSON.stringify(value) : value}`,
    ),
  );
}

function isBelowLimitSql(limit: number | null, countSql: Prisma.Sql): Prisma.Sql {
  return limit === null ? Prisma.sql`TRUE` : Prisma.sql`(${countSql}) < ${limit}`;
}

function hasActivePlaceSql(productId: string, activeLimit: number | null): Prisma.Sql {
  return isBelowLimitSql(
    activeLimit,
    Prisma.sql`
      SELECT COUNT(*) FROM "campaign" other
      WHERE other."productId" = ${productId} AND other."status" = 'active'
    `,
  );
}

function hasOnlyNamesSql(names: readonly string[], others: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM "campaign" other
    WHERE ${others}
      AND other."name" NOT IN (SELECT "value" FROM json_each(${JSON.stringify(names)}))
  )`;
}

export interface CampaignDelegate {
  findFirst(args: { where: Prisma.CampaignWhereInput }): Promise<CampaignRow | null>;
  findMany<T extends Prisma.CampaignFindManyArgs>(
    args: Prisma.SelectSubset<T, Prisma.CampaignFindManyArgs>,
  ): Promise<Array<Prisma.CampaignGetPayload<T>>>;
  updateManyAndReturn(args: {
    where: Prisma.CampaignWhereInput;
    data: Prisma.CampaignUncheckedUpdateManyInput;
  }): Promise<CampaignRow[]>;
}

export interface CampaignRepositoryParams {
  campaign: CampaignDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class CampaignRepository {
  public constructor(private readonly prisma: CampaignRepositoryParams) {}

  public async findById(
    id: string,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const row = await tx.campaign.findFirst({ where: { id } });
    return row === null ? null : toCampaign(row);
  }

  public async findOfOrganization(
    organizationId: string,
    id: string,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const row = await tx.campaign.findFirst({ where: { id, organizationId } });
    return row === null ? null : toCampaign(row);
  }

  public async listByProductId(
    productId: string,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign[]> {
    return this.listOldestFirst({ productId }, tx);
  }

  public async listByOrganizationId(
    organizationId: string,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign[]> {
    return this.listOldestFirst({ product: { organizationId } }, tx);
  }

  public async listIdsAfter(
    afterId: string,
    limit: number,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Array<Pick<Campaign, "id" | "productId">>> {
    return tx.campaign.findMany({
      where: { id: { gt: afterId } },
      orderBy: { id: "asc" },
      select: { id: true, productId: true },
      take: limit,
    });
  }

  public async listPayingWithChosenEvents(
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<CampaignProduct[]> {
    return this.listPaying({ trackedEvents: { not: Prisma.DbNull } }, {}, tx);
  }

  public async listPayingWithoutOldPlan(
    { plannedBefore, unchangedSince }: WithoutOldPlanInput,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<CampaignProduct[]> {
    const isUnchanged = { updatedAt: { lte: unchangedSince } };

    return this.listPaying(
      {
        ...isUnchanged,
        queries: {
          none: { createdAt: { lt: plannedBefore }, origin: { not: ProductQueryOrigin.keyword } },
        },
      },
      { ...isUnchanged, onboardingStep: null, previewEndsAt: null },
      tx,
    );
  }

  public async createIfRoom(
    productId: string,
    { name, ...settings }: NewCampaign,
    { activeLimit, limit, otherNames }: CampaignRoom,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const id = crypto.randomUUID();
    const now = new Date();
    const listOf = (column: keyof typeof settings & StringListColumn): string =>
      JSON.stringify(settings[column]);
    const created = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "campaign" (
        "id", "organizationId", "productId", "name", "status", "icp", "targetTitles",
        "targetIndustries", "targetLocations", "targetCompanyTypes", "targetCompanySizes",
        "exclusions", "keywords", "keywordSuggestions", "trackedEvents", "campaignGoal",
        "messageMode", "tone", "voice", "painPoints", "createdAt", "updatedAt"
      )
      SELECT
        ${id}, p."organizationId", p."id", ${name},
        iif(${hasActivePlaceSql(productId, activeLimit)}, 'active', 'paused'),
        ${settings.icp}, ${listOf("targetTitles")}, ${listOf("targetIndustries")},
        ${listOf("targetLocations")}, ${listOf("targetCompanyTypes")},
        ${listOf("targetCompanySizes")}, ${listOf("exclusions")}, ${listOf("keywords")},
        ${listOf("keywordSuggestions")}, first."trackedEvents", first."campaignGoal",
        first."messageMode", first."tone", first."voice", first."painPoints", ${now}, ${now}
      FROM "product" p
      JOIN "campaign" first ON first."id" = p."id"
      WHERE p."id" = ${productId} AND p."status" = 'ready' AND p."onboardingStep" IS NULL
        AND ${isBelowLimitSql(
          limit,
          Prisma.sql`SELECT COUNT(*) FROM "campaign" other WHERE other."productId" = ${productId}`,
        )}
        AND ${hasOnlyNamesSql(otherNames, Prisma.sql`other."productId" = ${productId}`)}
    `);

    return created === 0 ? null : this.findById(id, tx);
  }

  public async resumeIfRoom(
    { id, productId, updatedAt }: Pick<Campaign, "id" | "productId" | "updatedAt">,
    activeLimit: number | null,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const resumed = await tx.$executeRaw(Prisma.sql`
      UPDATE "campaign"
      SET "status" = 'active', "updatedAt" = max("updatedAt", ${nextUpdatedAt(updatedAt)})
      WHERE "id" = ${id} AND "status" = 'paused' AND ${hasActivePlaceSql(productId, activeLimit)}
    `);

    return resumed === 0 ? null : this.findById(id, tx);
  }

  public async saveMessageMode(
    id: string,
    messageMode: MessageMode,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "campaign" SET "messageMode" = ${messageMode} WHERE "id" = ${id}
    `);
  }

  public async updateIfUnchanged(
    campaign: Campaign,
    data: CampaignUpdate,
    conditions: CampaignConditions | NameConditions = {},
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const { id, updatedAt } = campaign;
    const next = nextUpdatedAt(updatedAt);

    if ("otherNames" in conditions) {
      return this.updateWithName(campaign, { conditions, data, updatedAt: next }, tx);
    }

    const { product, version } = conditions;
    const [row] = await tx.campaign.updateManyAndReturn({
      where: {
        id,
        product: product && { updatedAt: product.updatedAt, version: product.version },
        updatedAt,
        version,
      },
      data: { ...toUpdateData(data), updatedAt: next },
    });

    return row === undefined ? null : toCampaign(row);
  }

  public async saveProgress(
    campaign: Campaign,
    data: CampaignUpdate,
    conditions: NameConditions | ProgressConditions,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const { id, updatedAt } = campaign;
    const productStatus = ProductStatus.building;

    if ("otherNames" in conditions) {
      return this.updateWithName(campaign, { conditions, data, productStatus, updatedAt }, tx);
    }

    const { product, version } = conditions;
    const [row] = await tx.campaign.updateManyAndReturn({
      where: {
        id,
        product: {
          status: productStatus,
          updatedAt: product.updatedAt,
          version: product.version,
        },
        updatedAt,
        version,
      },
      data: { ...toUpdateData(data), updatedAt },
    });

    return row === undefined ? null : toCampaign(row);
  }

  public async undo(
    { id, updatedAt, version }: Campaign,
    changed: CampaignChanges,
    before: Campaign,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.campaign.updateManyAndReturn({
      where: { id, updatedAt, version },
      data: {
        ...toUpdateData(valuesOf(before, changed)),
        updatedAt: before.updatedAt,
        version: isNewVersion(changed, columnsOutsideVersion) ? version - 1 : version,
      },
    });
  }

  private async updateWithName(
    campaign: Campaign,
    { conditions: { otherNames, product }, data, productStatus, updatedAt }: NamedUpdate,
    tx: CampaignRepositoryParams,
  ): Promise<Campaign | null> {
    const { id, version } = campaign;
    const values = valuesOf(data, data);
    const written = await tx.$executeRaw(Prisma.sql`
      UPDATE "campaign" AS c
      SET ${assignmentsSql(values)}, "updatedAt" = ${updatedAt}, "version" = ${version + 1}
      WHERE c."id" = ${id} AND c."updatedAt" = ${campaign.updatedAt} AND c."version" = ${version}
        AND EXISTS (
          SELECT 1 FROM "product" p
          WHERE p."id" = c."productId" AND p."updatedAt" = ${product.updatedAt}
            AND p."version" = ${product.version}
            AND ${productStatus === undefined ? Prisma.sql`TRUE` : Prisma.sql`p."status" = ${productStatus}`}
        )
        AND ${hasOnlyNamesSql(
          otherNames,
          Prisma.sql`other."productId" = c."productId" AND other."id" <> c."id"`,
        )}
    `);

    return written === 0 ? null : { ...campaign, ...values, updatedAt, version: version + 1 };
  }

  public async listPayingFollowers(
    queryId: string,
    limit: number,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<CampaignProduct[]> {
    return this.listPaying({ queries: { some: { droppedAt: null, queryId } } }, {}, tx, limit);
  }

  private async listPaying(
    where: Prisma.CampaignWhereInput,
    ofProduct: Prisma.ProductWhereInput,
    tx: CampaignRepositoryParams,
    limit?: number,
  ): Promise<CampaignProduct[]> {
    const rows = await tx.campaign.findMany({
      include: withProduct,
      orderBy: { id: "asc" },
      take: limit,
      where: {
        ...where,
        product: {
          ...ofProduct,
          organization: payingSearchingOrganization,
          status: ProductStatus.ready,
        },
        status: CampaignStatus.active,
      },
    });

    return rows.map(({ product, ...campaign }) =>
      productOfCampaign(toProduct(product), toCampaign(campaign)),
    );
  }

  private async listOldestFirst(
    where: Prisma.CampaignWhereInput,
    tx: CampaignRepositoryParams,
  ): Promise<Campaign[]> {
    const rows = await tx.campaign.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    return rows.map(toCampaign);
  }
}
