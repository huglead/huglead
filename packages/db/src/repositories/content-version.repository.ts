import type { ContentNetwork, ContentSendState } from "@huglead/storage-values";
import { type ContentVersion as ContentVersionRow, Prisma } from "@prisma/client";
import { toD1Date } from "../d1-columns.js";
import type { ContentPost } from "./content-post.repository.js";
import { contentIsOn } from "./content-settings.repository.js";
import type { NewsStory } from "./news-story.repository.js";

export type ContentVersion = ContentVersionRow;

export type HeldContentVersion = ContentVersion & { adaptlyPostId: string };

export type ContentVersionWithPost = ContentVersion & { post: ContentPost & { story: NewsStory } };

export type ContentSendStep = Pick<
  ContentVersion,
  "adaptlyPostId" | "id" | "publishAskedAt" | "sendingSince" | "state"
>;

export type ContentSendChange = Partial<
  Pick<
    ContentVersion,
    | "accountId"
    | "adaptlyPostId"
    | "failure"
    | "failureDetail"
    | "isIncluded"
    | "publishAskedAt"
    | "sendingSince"
    | "state"
  >
>;

export type ContentPosted = Pick<ContentVersion, "postUrl"> & { postedAt: Date };

export interface StartSendingInput {
  at: Date;
  postId: string;
  versionIds: readonly string[];
}

export interface ListUnconfirmedInput {
  after: string;
  limit: number;
  sendingBefore: Date;
  state: Extract<ContentSendState, "sending" | "unsure">;
}

export interface ListLeftoverInput {
  after: string;
  askedBefore: Date;
  discardedBefore: Date;
  limit: number;
  organizationId?: string;
}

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

const START_OF_SENDING = {
  failure: null,
  failureDetail: null,
  isIncluded: true,
  state: "sending",
} as const satisfies ContentSendChange;

export interface ContentVersionDelegate {
  findFirst(args: {
    where: Prisma.ContentVersionWhereInput;
    include: { post: { include: { story: true } } };
  }): Promise<ContentVersionWithPost | null>;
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

function isAtStep({
  adaptlyPostId,
  id,
  publishAskedAt,
  sendingSince,
  state,
}: ContentSendStep): Prisma.ContentVersionWhereInput {
  return { adaptlyPostId, id, publishAskedAt, sendingSince, state };
}

function isHeld(version: ContentVersion): version is HeldContentVersion {
  return version.adaptlyPostId !== null;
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
        post: { discardedAt: null, id: postId, organizationId },
        writing: "ready",
        OR: [{ post: { status: { not: "out" } } }, { state: "failed" }],
      },
      data: { text },
    });

    return count > 0;
  }

  public async findWithPost(
    where: Pick<ContentVersion, "id"> | { adaptlyPostId: string },
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<ContentVersionWithPost | null> {
    return tx.contentVersion.findFirst({
      where:
        "adaptlyPostId" in where
          ? { OR: [where, { oldPosts: { some: { id: where.adaptlyPostId } } }] }
          : where,
      include: { post: { include: { story: true } } },
    });
  }

  public async includeNetworks(
    postId: string,
    networks: readonly ContentNetwork[],
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "content_version" SET "isIncluded" = "network" IN (${Prisma.join([...networks])})
      WHERE "postId" = ${postId} AND EXISTS (
        SELECT 1 FROM "content_post" p
        WHERE p."id" = "content_version"."postId" AND p."status" = 'draft'
      )
    `);
  }

  public async startSending(
    { at, postId, versionIds }: StartSendingInput,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentVersion.updateMany({
      where: {
        id: { in: [...versionIds] },
        post: { discardedAt: null, id: postId, scheduledAt: at, status: "out" },
        state: "idle",
        writing: "ready",
      },
      data: { ...START_OF_SENDING, sendingSince: at },
    });

    return count > 0;
  }

  public async sendAgain(
    id: string,
    at: Date,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentVersion.updateMany({
      where: {
        id,
        post: { discardedAt: null, organization: contentIsOn, status: "out" },
        state: "failed",
      },
      data: { ...START_OF_SENDING, sendingSince: at },
    });

    return count > 0;
  }

  public async changeSending(
    step: ContentSendStep,
    change: ContentSendChange,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentVersion.updateMany({ where: isAtStep(step), data: change });
    return count > 0;
  }

  public async claimPublishing(
    step: ContentSendStep,
    publishAskedAt: Date,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentVersion.updateMany({
      where: { ...isAtStep(step), account: { connectedAt: { not: null } } },
      data: { publishAskedAt },
    });

    return count > 0;
  }

  public async markPosted(
    { adaptlyPostId, id }: Pick<ContentVersion, "id"> & { adaptlyPostId: string },
    { postedAt, postUrl }: ContentPosted,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentVersion.updateMany({
      where: { adaptlyPostId, id, state: { in: ["sending", "failed", "unsure"] } },
      data: { failure: null, failureDetail: null, postedAt, postUrl, state: "posted" },
    });
  }

  public async listUnconfirmed(
    { after, limit, sendingBefore, state }: ListUnconfirmedInput,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<ContentVersion[]> {
    return tx.contentVersion.findMany({
      where: { id: { gt: after }, sendingSince: { lt: sendingBefore }, state },
      orderBy: [{ id: "asc" }],
      take: limit,
    });
  }

  public async listLeftover(
    { after, askedBefore, discardedBefore, limit, organizationId }: ListLeftoverInput,
    tx: ContentVersionRepositoryParams = this.prisma,
  ): Promise<HeldContentVersion[]> {
    const versions = await tx.contentVersion.findMany({
      where: {
        adaptlyPostId: { not: null },
        id: { gt: after },
        post: { organizationId },
        OR: [
          {
            post: { discardedAt: { lt: discardedBefore } },
            state: { in: ["failed", "idle"] },
          },
          {
            post: { organization: { deletedAt: { not: null } } },
            OR: [
              { state: { in: ["failed", "idle"] } },
              {
                OR: [{ publishAskedAt: null }, { publishAskedAt: { lt: askedBefore } }],
                state: { in: ["sending", "unsure"] },
              },
            ],
          },
        ],
      },
      orderBy: [{ id: "asc" }],
      take: limit,
    });

    return versions.filter(isHeld);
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
