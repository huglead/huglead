import type { MessageMode, OwnAccounts, ProductCompetitor } from "@huglead/storage-values";
import { OwnAccountsSchema, ProductCompetitorSchema, ProductStatus } from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import {
  collectChunked,
  decodeJsonColumn,
  decodeSentLists,
  decodeStringList,
} from "../d1-columns.js";
import { payingSearchingOrganization } from "./live-subscriber.js";
import { isNewVersion, nextUpdatedAt, type RowLock, type SeenRow } from "./row-lock.js";

export const columnsOfCampaign = {
  campaignGoal: true,
  exclusions: true,
  icp: true,
  keywords: true,
  keywordSuggestions: true,
  targetCompanySizes: true,
  targetCompanyTypes: true,
  targetIndustries: true,
  targetLocations: true,
  targetTitles: true,
  trackedEvents: true,
} as const satisfies Prisma.ProductOmit;

type ProductRow = Prisma.ProductGetPayload<{ omit: typeof columnsOfCampaign }>;

const stringListColumns = ["painPoints", "keyFeatures", "socialProof"] as const;

type StringListColumn = (typeof stringListColumns)[number];

interface ProductJsonColumns extends Record<StringListColumn, string[]> {
  competitors: ProductCompetitor[];
  ownAccounts: OwnAccounts;
}

export type Product = Omit<ProductRow, keyof ProductJsonColumns> & ProductJsonColumns;

export type ProductCreate = Pick<
  Prisma.ProductUncheckedCreateInput,
  "description" | "name" | "onboardingStep" | "organizationId" | "status"
> & { id: string; url: string | null };

export type ProductUpdate = Omit<
  Prisma.ProductUncheckedUpdateManyInput,
  keyof ProductJsonColumns | keyof typeof columnsOfCampaign | "version"
> &
  Partial<ProductJsonColumns>;

type ProductLock = RowLock & { campaignId?: never };

const columnsOutsideVersion: ReadonlySet<string> = new Set<keyof ProductUpdate>([
  "messageMode",
  "onboardingStep",
  "previewEndsAt",
  "status",
  "updatedAt",
]);

const CompetitorsSchema = z.array(ProductCompetitorSchema);

function decodeCompetitors(value: unknown): ProductCompetitor[] {
  return decodeJsonColumn("product.competitors", CompetitorsSchema, value);
}

function decodeOwnAccounts(value: unknown): OwnAccounts {
  return decodeJsonColumn("product.ownAccounts", OwnAccountsSchema, value);
}

function decodeListColumn(column: StringListColumn, value: unknown): string[] {
  return decodeStringList(`product.${column}`, value);
}

export function toProduct(row: ProductRow): Product {
  return {
    ...row,
    competitors: decodeCompetitors(row.competitors),
    painPoints: decodeListColumn("painPoints", row.painPoints),
    keyFeatures: decodeListColumn("keyFeatures", row.keyFeatures),
    socialProof: decodeListColumn("socialProof", row.socialProof),
    ownAccounts: decodeOwnAccounts(row.ownAccounts),
  };
}

function toUpdateData(data: ProductUpdate): Prisma.ProductUncheckedUpdateManyInput {
  const { competitors, ownAccounts } = data;

  return {
    ...data,
    ...(competitors === undefined ? {} : { competitors: decodeCompetitors(competitors) }),
    ...(ownAccounts === undefined ? {} : { ownAccounts: decodeOwnAccounts(ownAccounts) }),
    ...decodeSentLists(stringListColumns, data, decodeListColumn),
    ...(isNewVersion(data, columnsOutsideVersion) ? { version: { increment: 1 } } : {}),
  };
}

export function isOnboarding({
  onboardingStep,
  previewEndsAt,
}: Pick<Product, "onboardingStep" | "previewEndsAt">): boolean {
  return onboardingStep !== null || previewEndsAt !== null;
}

export function isSetUp(
  product: Pick<Product, "offer" | "onboardingStep" | "previewEndsAt">,
): boolean {
  return product.offer !== "" && !isOnboarding(product);
}

interface ProductConditions {
  campaign?: SeenRow;
  version?: number;
}

function isAsSeen(
  { id, updatedAt }: ProductLock,
  { campaign, version }: ProductConditions,
): Prisma.ProductWhereInput {
  return {
    campaigns: campaign && {
      some: { id: campaign.id, updatedAt: campaign.updatedAt, version: campaign.version },
    },
    id,
    updatedAt,
    version,
  };
}

interface PaidOnboardingInput {
  limit: number;
  untouchedSince: Date;
}

interface OnboardingStepSave {
  seen?: string;
  step: string;
}

export interface ProductDelegate {
  findFirst(args: {
    omit: typeof columnsOfCampaign;
    where: Prisma.ProductWhereInput;
  }): Promise<ProductRow | null>;
  findMany(args: {
    omit: typeof columnsOfCampaign;
    where: Prisma.ProductWhereInput;
    orderBy?: Prisma.ProductOrderByWithRelationInput;
    take?: number;
  }): Promise<ProductRow[]>;
  update(args: {
    omit: typeof columnsOfCampaign;
    where: { id: string };
    data: Prisma.ProductUncheckedUpdateManyInput;
  }): Promise<ProductRow>;
  updateManyAndReturn(args: {
    omit: typeof columnsOfCampaign;
    where: Prisma.ProductWhereInput;
    data: Prisma.ProductUncheckedUpdateManyInput;
  }): Promise<ProductRow[]>;
}

export interface ProductRepositoryParams {
  product: ProductDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class ProductRepository {
  public constructor(private readonly prisma: ProductRepositoryParams) {}

  public async createIfOrganizationHasNone(
    {
      description,
      id,
      name,
      onboardingStep,
      organizationId,
      status = ProductStatus.building,
      url,
    }: ProductCreate,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const now = new Date();
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "product" (
        "id", "organizationId", "url", "name", "description", "competitors", "painPoints",
        "exclusions", "status", "onboardingStep", "createdAt", "updatedAt"
      )
      SELECT ${id}, ${organizationId}, ${url}, ${name}, ${description ?? null}, '[]', '[]', '[]',
        ${status}, ${onboardingStep ?? null}, ${now}, ${now}
      WHERE NOT EXISTS (SELECT 1 FROM "product" WHERE "organizationId" = ${organizationId})
      ON CONFLICT DO NOTHING
    `);

    return inserted > 0;
  }

  public async findById(
    id: string,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product | null> {
    const row = await tx.product.findFirst({ omit: columnsOfCampaign, where: { id } });
    return row === null ? null : toProduct(row);
  }

  public async findByOrganizationId(
    organizationId: string,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product | null> {
    const row = await tx.product.findFirst({ omit: columnsOfCampaign, where: { organizationId } });
    return row === null ? null : toProduct(row);
  }

  public async listByOrganizationIds(
    organizationIds: readonly string[],
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product[]> {
    const rows = await collectChunked(organizationIds, async (chunk) =>
      tx.product.findMany({ omit: columnsOfCampaign, where: { organizationId: { in: chunk } } }),
    );
    return rows.map(toProduct);
  }

  public async listPaidUnfinished(
    { limit, untouchedSince }: PaidOnboardingInput,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product[]> {
    const rows = await tx.product.findMany({
      omit: columnsOfCampaign,
      where: {
        organization: payingSearchingOrganization,
        OR: [
          { status: "building", updatedAt: { lt: untouchedSince } },
          {
            AND: [
              { OR: [{ onboardingStep: { not: null } }, { previewEndsAt: { not: null } }] },
              { OR: [{ status: "ready" }, { status: "needs_description", offer: { not: "" } }] },
            ],
          },
        ],
      },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });

    return rows.map(toProduct);
  }

  public async update(
    id: string,
    data: ProductUpdate,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product> {
    return toProduct(
      await tx.product.update({
        omit: columnsOfCampaign,
        where: { id },
        data: toUpdateData(data),
      }),
    );
  }

  public async saveOnboardingStep(
    organizationId: string,
    { seen, step }: OnboardingStepSave,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const isAsSeen =
      seen === undefined
        ? Prisma.sql`"onboardingStep" IS NOT NULL`
        : Prisma.sql`"onboardingStep" IN (${seen}, ${step})`;
    const saved = await tx.$executeRaw(Prisma.sql`
      UPDATE "product" SET "onboardingStep" = ${step}
      WHERE "organizationId" = ${organizationId} AND ${isAsSeen}
    `);

    return saved > 0;
  }

  public async saveMessageMode(
    id: string,
    messageMode: MessageMode,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "product" SET "messageMode" = ${messageMode} WHERE "id" = ${id}
    `);
  }

  public async updateIfUnchanged(
    lock: ProductLock,
    data: ProductUpdate,
    conditions?: ProductConditions,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product | null> {
    const updatedAt = nextUpdatedAt(lock.updatedAt);
    return this.updateAsSeen(lock, { ...data, updatedAt }, tx, conditions);
  }

  public async saveProgress(
    lock: ProductLock,
    data: ProductUpdate,
    conditions?: ProductConditions,
    tx: ProductRepositoryParams = this.prisma,
  ): Promise<Product | null> {
    return this.updateAsSeen(lock, { ...data, updatedAt: lock.updatedAt }, tx, conditions);
  }

  private async updateAsSeen(
    lock: ProductLock,
    data: ProductUpdate,
    tx: ProductRepositoryParams,
    conditions: ProductConditions = {},
  ): Promise<Product | null> {
    const [row] = await tx.product.updateManyAndReturn({
      omit: columnsOfCampaign,
      where: isAsSeen(lock, conditions),
      data: toUpdateData(data),
    });

    return row === undefined ? null : toProduct(row);
  }
}
