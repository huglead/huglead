import type { ContentNetwork } from "@huglead/storage-values";
import { type ContentVersion as ContentVersionRow, Prisma } from "@prisma/client";
import { toD1Date } from "../d1-columns.js";

export type ContentVersion = ContentVersionRow;

export interface ContentWritingRun {
  networks: readonly ContentNetwork[];
  postId: string;
  startedAt: Date;
}

export interface ContentVersionWriting {
  network: ContentNetwork;
  postId: string;
  startedAt: Date;
}

export interface ContentVersionPlace {
  network: ContentNetwork;
  organizationId: string;
  postId: string;
}

export interface OtherVersionsInput extends ContentVersionPlace {
  limit: number;
  storyId: string;
}

export interface ContentVersionDelegate {
  findMany(args: {
    where: Prisma.ContentVersionWhereInput;
    orderBy: Prisma.ContentVersionOrderByWithRelationInput[];
    take: number;
  }): Promise<ContentVersion[]>;
  updateMany(args: {
    where: Prisma.ContentVersionWhereInput;
    data: Prisma.ContentVersionUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface ContentVersionRepositoryParams {
  contentVersion: ContentVersionDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class ContentVersionRepository {
  public constructor(private readonly prisma: ContentVersionRepositoryParams) {}

  public async startWriting(
    { networks, postId, startedAt }: ContentWritingRun,
    stalledBefore: Date,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const rows = networks.map((network) => ({ id: crypto.randomUUID(), network }));
    const started = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "content_version" ("id", "postId", "network", "writing", "writingStartedAt")
      SELECT r."value"->>'id', ${postId}, r."value"->>'network', 'writing', ${toD1Date(startedAt)}
      FROM json_each(${JSON.stringify(rows)}) r
      WHERE true
      ON CONFLICT ("postId", "network") DO UPDATE SET
        "writing" = excluded."writing", "writingStartedAt" = excluded."writingStartedAt"
      WHERE "content_version"."writing" = 'failed'
        OR ("content_version"."writing" = 'writing'
          AND "content_version"."writingStartedAt" < ${toD1Date(stalledBefore)})
    `);

    return started > 0;
  }

  public async finishWriting(
    { network, postId, startedAt }: ContentVersionWriting,
    text: string,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentVersion.updateMany({
      where: { network, postId, writing: "writing", writingStartedAt: startedAt },
      data: { text, writing: "ready" },
    });
  }

  public async failWriting(
    { networks, postId, startedAt }: ContentWritingRun,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentVersion.updateMany({
      where: {
        network: { in: [...networks] },
        postId,
        writing: "writing",
        writingStartedAt: startedAt,
      },
      data: { writing: "failed" },
    });
  }

  public async saveText(
    { network, organizationId, postId }: ContentVersionPlace,
    text: string,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentVersion.updateMany({
      where: {
        network,
        post: { discardedAt: null, id: postId, organizationId, status: { not: "out" } },
        writing: "ready",
      },
      data: { text },
    });

    return count > 0;
  }

  public async listTextsOfStory(
    { storyId, ...other }: OtherVersionsInput,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<string[]> {
    return this.listTexts(other, { storyId }, tx);
  }

  public async listTextsOfOtherStories(
    { storyId, ...other }: OtherVersionsInput,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<string[]> {
    return this.listTexts(other, { storyId: { not: storyId } }, tx);
  }

  private async listTexts(
    { limit, network, organizationId, postId }: Omit<OtherVersionsInput, "storyId">,
    ofStories: Prisma.ContentPostWhereInput,
    tx: ContentVersionRepositoryParams,
  ): Promise<string[]> {
    const versions = await tx.contentVersion.findMany({
      where: {
        network,
        post: { ...ofStories, discardedAt: null, id: { not: postId }, organizationId },
        text: { not: "" },
        writing: "ready",
      },
      orderBy: [{ post: { createdAt: "desc" } }, { id: "asc" }],
      take: limit,
    });

    return versions.map(({ text }) => text);
  }
}
