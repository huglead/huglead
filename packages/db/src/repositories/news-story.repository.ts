import { type NewsStory as NewsStoryRow, Prisma } from "@prisma/client";
import { countChunked, toD1Date } from "../d1-columns.js";

export type NewsStory = NewsStoryRow;

export type NewsStoryCreate = Pick<
  NewsStory,
  "photoPendingUntil" | "publishedAt" | "publisher" | "summary" | "title" | "url" | "vendorStoryId"
>;

export type NewsStoryPhoto = Pick<NewsStory, "id" | "photoKey">;

interface FetchedNews {
  fetchedAt: Date;
  organizationId: string;
}

export interface NewsStoryDelegate {
  deleteMany(args: { where: Prisma.NewsStoryWhereInput }): Promise<{ count: number }>;
  findFirst(args: { where: Prisma.NewsStoryWhereInput }): Promise<NewsStory | null>;
  findMany(args: {
    where: Prisma.NewsStoryWhereInput;
    orderBy: Prisma.NewsStoryOrderByWithRelationInput;
    take?: number;
  }): Promise<NewsStory[]>;
  updateMany(args: {
    where: Prisma.NewsStoryWhereInput;
    data: Prisma.NewsStoryUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface NewsStoryRepositoryParams {
  newsStory: NewsStoryDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

const WITHOUT_POSTS = { contentPosts: { none: {} } } satisfies Prisma.NewsStoryWhereInput;

function toSavedRow(
  { photoPendingUntil, publishedAt, ...story }: NewsStoryCreate,
  index: number,
): Record<string, number | string | null> {
  return {
    ...story,
    id: crypto.randomUUID(),
    photoPendingUntil: photoPendingUntil === null ? null : toD1Date(photoPendingUntil),
    publishedAt: toD1Date(publishedAt),
    rank: index + 1,
  };
}

export class NewsStoryRepository {
  public constructor(private readonly prisma: NewsStoryRepositoryParams) {}

  public async saveFetched(
    { fetchedAt, organizationId }: FetchedNews,
    stories: readonly NewsStoryCreate[],
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "news_story" (
        "id", "organizationId", "url", "vendorStoryId", "title", "summary", "publisher",
        "publishedAt", "photoPendingUntil", "rank", "fetchedAt"
      )
      SELECT
        s."value"->>'id', ${organizationId}, s."value"->>'url', s."value"->>'vendorStoryId',
        s."value"->>'title', s."value"->>'summary', s."value"->>'publisher',
        s."value"->>'publishedAt', s."value"->>'photoPendingUntil', s."value"->>'rank', ${fetchedAt}
      FROM json_each(${JSON.stringify(stories.map(toSavedRow))}) s
      WHERE true
      ON CONFLICT ("organizationId", "url") DO UPDATE SET
        "vendorStoryId" = excluded."vendorStoryId", "title" = excluded."title",
        "summary" = excluded."summary", "publisher" = excluded."publisher",
        "publishedAt" = excluded."publishedAt", "rank" = excluded."rank",
        "fetchedAt" = excluded."fetchedAt",
        "photoPendingUntil" = CASE
          WHEN "news_story"."photoKey" IS NULL THEN excluded."photoPendingUntil"
        END
    `);
  }

  public async listFetched(
    { fetchedAt, organizationId }: FetchedNews,
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<NewsStory[]> {
    return tx.newsStory.findMany({
      where: { fetchedAt, organizationId },
      orderBy: { rank: "asc" },
    });
  }

  public async settlePhoto(
    id: string,
    photoKey: string | null,
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.newsStory.updateMany({ where: { id }, data: { photoKey, photoPendingUntil: null } });
  }

  public async findOfOrganization(
    { id, organizationId }: Pick<NewsStory, "id" | "organizationId">,
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<NewsStory | null> {
    return tx.newsStory.findFirst({ where: { id, organizationId } });
  }

  public async saveArticle(
    id: string,
    article: string,
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.newsStory.updateMany({ where: { id }, data: { article } });
  }

  public async listUnusedBefore(
    before: Date,
    limit: number,
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<NewsStoryPhoto[]> {
    return tx.newsStory.findMany({
      where: { ...WITHOUT_POSTS, fetchedAt: { lt: before } },
      orderBy: { fetchedAt: "asc" },
      take: limit,
    });
  }

  public async deleteByIds(
    ids: readonly string[],
    tx: NewsStoryRepositoryParams = this.prisma,
  ): Promise<void> {
    await countChunked(ids, async (chunk) => {
      const { count } = await tx.newsStory.deleteMany({
        where: { ...WITHOUT_POSTS, id: { in: chunk } },
      });
      return count;
    });
  }
}
