import type { ContentNetwork } from "@huglead/storage-values";
import { type ContentOldPost, Prisma } from "@prisma/client";

export type ContentOldPostWithNetwork = ContentOldPost & { version: { network: ContentNetwork } };

export interface ListUnwantedInput {
  after: string;
  discardedBefore: Date;
  limit: number;
  organizationId?: string;
}

export interface ContentOldPostDelegate {
  deleteMany(args: { where: Prisma.ContentOldPostWhereInput }): Promise<{ count: number }>;
  findMany(args: {
    where: Prisma.ContentOldPostWhereInput;
    include: { version: { select: { network: true } } };
    orderBy: Prisma.ContentOldPostOrderByWithRelationInput[];
    take?: number;
  }): Promise<ContentOldPostWithNetwork[]>;
}

export interface ContentOldPostRepositoryParams {
  contentOldPost: ContentOldPostDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class ContentOldPostRepository {
  public constructor(private readonly prisma: ContentOldPostRepositoryParams) {}

  public async add(
    { id, versionId }: ContentOldPost,
    tx: ContentOldPostRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const added = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "content_old_post" ("id", "versionId")
      SELECT ${id}, "id" FROM "content_version" WHERE "id" = ${versionId}
      ON CONFLICT ("id") DO UPDATE SET "versionId" = excluded."versionId"
    `);

    return added > 0;
  }

  public async listOfVersion(
    versionId: string,
    tx: ContentOldPostRepositoryParams = this.prisma,
  ): Promise<ContentOldPostWithNetwork[]> {
    return tx.contentOldPost.findMany({
      where: { versionId },
      include: { version: { select: { network: true } } },
      orderBy: [{ id: "asc" }],
    });
  }

  public async listUnwanted(
    { after, discardedBefore, limit, organizationId }: ListUnwantedInput,
    tx: ContentOldPostRepositoryParams = this.prisma,
  ): Promise<ContentOldPostWithNetwork[]> {
    return tx.contentOldPost.findMany({
      where: {
        id: { gt: after },
        version: {
          post: {
            organizationId,
            OR: [
              { discardedAt: { lt: discardedBefore } },
              { organization: { deletedAt: { not: null } } },
            ],
          },
        },
      },
      include: { version: { select: { network: true } } },
      orderBy: [{ id: "asc" }],
      take: limit,
    });
  }

  public async deleteById(
    id: string,
    tx: ContentOldPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentOldPost.deleteMany({ where: { id } });
  }
}
