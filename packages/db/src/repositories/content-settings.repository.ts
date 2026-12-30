import { type ContentSettings as ContentSettingsRow, Prisma } from "@prisma/client";

export type ContentSettings = ContentSettingsRow;

export type NewsDates = Pick<ContentSettings, "newsFetchedAt" | "newsRequestedAt">;

export interface NewsRequest {
  organizationId: string;
  requestedAt: Date;
}

// An organization without a row has never touched the switch, so it is on.
export const contentIsOn = {
  contentSettings: { isNot: { isOn: false } },
} satisfies Prisma.OrganizationWhereInput;

export interface ContentSettingsDelegate {
  deleteMany(args: { where: Prisma.ContentSettingsWhereInput }): Promise<{ count: number }>;
  findUnique(args: {
    where: Prisma.ContentSettingsWhereUniqueInput;
  }): Promise<ContentSettings | null>;
  updateMany(args: {
    where: Prisma.ContentSettingsWhereInput;
    data: Prisma.ContentSettingsUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface ContentSettingsRepositoryParams {
  contentSettings: ContentSettingsDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class ContentSettingsRepository {
  public constructor(private readonly prisma: ContentSettingsRepositoryParams) {}

  public async findByOrganizationId(
    organizationId: string,
    tx: ContentSettingsRepositoryParams = this.prisma,
  ): Promise<ContentSettings | null> {
    return tx.contentSettings.findUnique({ where: { organizationId } });
  }

  public async setOn(
    { isOn, organizationId }: Pick<ContentSettings, "isOn" | "organizationId">,
    tx: ContentSettingsRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "content_settings" ("organizationId", "isOn") VALUES (${organizationId}, ${isOn})
      ON CONFLICT ("organizationId") DO UPDATE SET "isOn" = excluded."isOn"
    `);
  }

  public async requestNews(
    { organizationId, requestedAt }: NewsRequest,
    { newsFetchedAt, newsRequestedAt }: NewsDates,
    tx: ContentSettingsRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const requested = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "content_settings" ("organizationId", "newsRequestedAt")
      VALUES (${organizationId}, ${requestedAt})
      ON CONFLICT ("organizationId") DO UPDATE SET "newsRequestedAt" = excluded."newsRequestedAt"
      WHERE "isOn" AND "newsRequestedAt" IS ${newsRequestedAt} AND "newsFetchedAt" IS ${newsFetchedAt}
    `);

    return requested > 0;
  }

  public async finishNews(
    { organizationId, requestedAt }: NewsRequest,
    fetchedAt: Date,
    tx: ContentSettingsRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentSettings.updateMany({
      where: { organizationId, newsRequestedAt: requestedAt },
      data: { newsFailedAt: null, newsFetchedAt: fetchedAt, newsRequestedAt: null },
    });
  }

  public async failNews(
    { organizationId, requestedAt }: NewsRequest,
    failedAt: Date,
    tx: ContentSettingsRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentSettings.updateMany({
      where: { organizationId, newsRequestedAt: requestedAt },
      data: { newsFailedAt: failedAt, newsRequestedAt: null },
    });
  }

  public async deleteOfDeletedOrganization(
    organizationId: string,
    deletedBefore: Date,
    tx: ContentSettingsRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentSettings.deleteMany({
      where: { organization: { deletedAt: { lte: deletedBefore } }, organizationId },
    });
  }
}
