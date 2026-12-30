import {
  ContentNetworkSchema,
  ContentPostStatusSchema,
  ContentSendStateSchema,
  ContentWritingSchema,
} from "@huglead/storage-values";
import { type ContentPost as ContentPostRow, Prisma } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema } from "../d1-columns.js";
import type { ContentVersion } from "./content-version.repository.js";
import type { NewsStory } from "./news-story.repository.js";
import { FlagSchema, parseRawRows } from "./row-page.js";

export type ContentPost = ContentPostRow;

export type ContentPostCreate = Pick<
  ContentPost,
  "createdAt" | "createdById" | "id" | "organizationId" | "scheduledAt" | "storyId"
>;

export type ContentPostWithStory = ContentPost & { story: NewsStory; versions: ContentVersion[] };

export type ContentPostPlace = Pick<ContentPost, "id" | "organizationId">;

export interface ContentOutlineInput {
  limit: number;
  organizationId: string;
  storyId?: string;
  textLength: number;
}

export interface ContentPostDelegate {
  count(args: { where: Prisma.ContentPostWhereInput }): Promise<number>;
  create(args: { data: Prisma.ContentPostUncheckedCreateInput }): Promise<ContentPost>;
  deleteMany(args: { where: Prisma.ContentPostWhereInput }): Promise<{ count: number }>;
  findFirst(args: {
    where: Prisma.ContentPostWhereInput;
    include: { story: true; versions: true };
  }): Promise<ContentPostWithStory | null>;
  updateMany(args: {
    where: Prisma.ContentPostWhereInput;
    data: Prisma.ContentPostUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface ContentPostRepositoryParams {
  contentPost: ContentPostDelegate;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const OutlineVersionSchema = z.object({
  network: ContentNetworkSchema,
  postedAt: D1DateSchema.nullable(),
  state: ContentSendStateSchema,
  text: z.string(),
  writing: ContentWritingSchema,
  writingStartedAt: D1DateSchema,
});

const ContentPostOutlineSchema = z.object({
  createdAt: D1DateSchema,
  hasStoryLink: FlagSchema,
  id: z.string(),
  photoKey: z.string().nullable(),
  publisher: z.string(),
  scheduledAt: D1DateSchema,
  status: ContentPostStatusSchema,
  storyId: z.string(),
  title: z.string(),
  versions: z
    .string()
    .transform((versions): unknown => JSON.parse(versions))
    .pipe(z.array(OutlineVersionSchema)),
});

export type ContentPostOutline = z.infer<typeof ContentPostOutlineSchema>;

const WITH_STORY = { story: true, versions: true } as const;
const NOT_OUT = { status: { not: "out" } } satisfies Prisma.ContentPostWhereInput;

// A worker can stop after a post left the drafts and before a version is on its way, or after the
// last version was left out. `undecidedSince` marks such posts, so the cron job reads only those.
const UNSENT = {
  status: "out",
  versions: { none: { state: { not: "idle" } } },
} satisfies Prisma.ContentPostWhereInput;

const BACK_IN_DRAFTS = {
  status: "draft",
  undecidedSince: null,
} satisfies Prisma.ContentPostUncheckedUpdateManyInput;

export class ContentPostRepository {
  public constructor(private readonly prisma: ContentPostRepositoryParams) {}

  public async create(
    post: ContentPostCreate,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentPost.create({ data: post });
  }

  public async findById(
    id: string,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<ContentPostWithStory | null> {
    return tx.contentPost.findFirst({ where: { id }, include: WITH_STORY });
  }

  public async findOfOrganization(
    { id, organizationId }: ContentPostPlace,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<ContentPostWithStory | null> {
    return tx.contentPost.findFirst({
      where: { discardedAt: null, id, organizationId },
      include: WITH_STORY,
    });
  }

  public async listOutlines(
    { limit, organizationId, storyId, textLength }: ContentOutlineInput,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<ContentPostOutline[]> {
    const ofStory = storyId === undefined ? Prisma.empty : Prisma.sql`AND p."storyId" = ${storyId}`;
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT p."id", p."storyId", p."status", p."scheduledAt", p."hasStoryLink", p."createdAt",
        s."title", s."publisher", s."photoKey", (
          SELECT json_group_array(json_object(
            'network', v."network", 'postedAt', v."postedAt", 'state', v."state",
            'text', substr(v."text", 1, ${textLength}),
            'writing', v."writing", 'writingStartedAt', v."writingStartedAt"
          ))
          FROM "content_version" v WHERE v."postId" = p."id"
        ) AS "versions"
      FROM "content_post" p
      JOIN "news_story" s ON s."id" = p."storyId"
      WHERE p."organizationId" = ${organizationId} AND p."discardedAt" IS NULL ${ofStory}
      ORDER BY p."createdAt" DESC, p."id"
      LIMIT ${limit}
    `);

    return parseRawRows("listOutlines", ContentPostOutlineSchema, rows);
  }

  public async countDrafts(
    organizationId: string,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<number> {
    return tx.contentPost.count({ where: { discardedAt: null, organizationId, status: "draft" } });
  }

  public async setStoryLink(
    { id, organizationId }: ContentPostPlace,
    hasStoryLink: boolean,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentPost.updateMany({
      where: {
        discardedAt: null,
        id,
        organizationId,
        OR: [NOT_OUT, { versions: { some: { network: "linkedin", state: "failed" } } }],
      },
      data: { hasStoryLink },
    });

    return count > 0;
  }

  public async publish(
    { id, organizationId }: ContentPostPlace,
    at: Date,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentPost.updateMany({
      where: { ...NOT_OUT, discardedAt: null, id, organizationId },
      data: { scheduledAt: at, status: "out", undecidedSince: at },
    });

    return count > 0;
  }

  public async markUndecided(
    id: string,
    at: Date,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentPost.updateMany({
      where: { id, status: "out" },
      data: { undecidedSince: at },
    });
  }

  public async returnUnsentToDrafts(
    id: string,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentPost.updateMany({ where: { ...UNSENT, id }, data: BACK_IN_DRAFTS });
  }

  public async decideUndecided(
    undecidedUntil: Date,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    const undecidedSince = { lte: undecidedUntil };

    await tx.contentPost.updateMany({
      where: { ...UNSENT, undecidedSince },
      data: BACK_IN_DRAFTS,
    });
    await tx.contentPost.updateMany({ where: { undecidedSince }, data: { undecidedSince: null } });
  }

  public async discard(
    { id, organizationId }: ContentPostPlace,
    discardedAt: Date,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentPost.updateMany({
      where: {
        discardedAt: null,
        id,
        organizationId,
        versions: { none: { state: { in: ["posted", "sending", "unsure"] } } },
      },
      data: { discardedAt },
    });

    return count > 0;
  }

  public async restore(
    { id, organizationId }: ContentPostPlace,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.contentPost.updateMany({
      where: { id, organizationId },
      data: { discardedAt: null },
    });

    return count > 0;
  }

  public async deleteById(
    id: string,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentPost.deleteMany({ where: { id } });
  }

  public async deleteDiscarded(
    discardedBefore: Date,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentPost.deleteMany({ where: { discardedAt: { lt: discardedBefore } } });
  }

  public async deleteOfDeletedOrganization(
    organizationId: string,
    tx: ContentPostRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentPost.deleteMany({
      where: { organization: { deletedAt: { not: null } }, organizationId },
    });
  }
}
