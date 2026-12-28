import type { BuyingEvent } from "@huglead/storage-values";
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
import { columnsOfCampaign, type Product, toProduct } from "./product.repository.js";
import { isNewVersion, nextUpdatedAt, type RowLock, type SeenRow } from "./row-lock.js";

const stringListColumns = [
  "exclusions",
  "keywords",
  "keywordSuggestions",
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
  "trackedEvents",
] as const satisfies readonly (keyof typeof columnsOfCampaign)[];

type StringListColumn = (typeof stringListColumns)[number];

interface CampaignJsonColumns extends Record<StringListColumn, string[]> {
  trackedEvents: BuyingEvent[] | null;
}

export type Campaign = Omit<CampaignRow, keyof CampaignJsonColumns> & CampaignJsonColumns;

export type CampaignSettings = Pick<Campaign, keyof typeof columnsOfCampaign>;

export type CampaignUpdate = Partial<CampaignSettings & Pick<Campaign, "name" | "status">>;

export type CampaignProduct = CampaignSettings &
  Product & {
    campaignId: string;
    rows: { campaign: Campaign; product: Product };
  };

const columnsOutsideVersion: ReadonlySet<string> = new Set<keyof CampaignUpdate>([
  "keywordSuggestions",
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

const withProduct = {
  product: { omit: columnsOfCampaign },
} satisfies Prisma.CampaignInclude;

interface CampaignConditions {
  product?: SeenRow;
  version?: number;
}

interface ProgressConditions extends CampaignConditions {
  product: SeenRow;
}

interface WithoutOldPlanInput {
  plannedBefore: Date;
  unchangedSince: Date;
}

function valuesBefore(
  before: CampaignSettings,
  changed: Partial<CampaignSettings>,
): Partial<CampaignSettings> {
  const values: Partial<CampaignSettings> = {};
  const keep = <Column extends keyof CampaignSettings>(column: Column): void => {
    values[column] = before[column];
  };

  for (const column of settingColumns) {
    if (changed[column] !== undefined) {
      keep(column);
    }
  }

  return values;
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

  public async updateIfUnchanged(
    { id, updatedAt }: RowLock,
    data: CampaignUpdate,
    { product, version }: CampaignConditions = {},
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const [row] = await tx.campaign.updateManyAndReturn({
      where: {
        id,
        product: product && { updatedAt: product.updatedAt, version: product.version },
        updatedAt,
        version,
      },
      data: { ...toUpdateData(data), updatedAt: nextUpdatedAt(updatedAt) },
    });

    return row === undefined ? null : toCampaign(row);
  }

  public async saveProgress(
    { id, updatedAt }: RowLock,
    data: CampaignUpdate,
    { product, version }: ProgressConditions,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<Campaign | null> {
    const [row] = await tx.campaign.updateManyAndReturn({
      where: {
        id,
        product: {
          status: ProductStatus.building,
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
    changed: Partial<CampaignSettings>,
    before: Campaign,
    tx: CampaignRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.campaign.updateManyAndReturn({
      where: { id, updatedAt, version },
      data: {
        ...toUpdateData(valuesBefore(before, changed)),
        updatedAt: before.updatedAt,
        version: isNewVersion(changed, columnsOutsideVersion) ? version - 1 : version,
      },
    });
  }

  private async listPaying(
    where: Prisma.CampaignWhereInput,
    ofProduct: Prisma.ProductWhereInput,
    tx: CampaignRepositoryParams,
  ): Promise<CampaignProduct[]> {
    const rows = await tx.campaign.findMany({
      include: withProduct,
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
