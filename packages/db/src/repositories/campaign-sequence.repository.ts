import {
  SequenceStatusSchema,
  SequenceStepTypeSchema,
  type SequenceStep,
  type SequenceTemplate,
} from "@huglead/storage-values";
import type { CampaignSequence as CampaignSequenceRow, User } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { payingOrganization } from "./live-subscriber.js";
import { FlagSchema, IdRowSchema, parseRawRows } from "./row-page.js";
import { isPassed, type RunningSteps, type TypesOfAccounts } from "./running-sequence.js";
import { decodeSteps } from "./sequence-change.repository.js";

export interface CampaignSequence extends Pick<
  CampaignSequenceRow,
  "changeId" | "editingSince" | "status" | "version"
> {
  isEditing: boolean;
  nextId: string | null;
  previousId: string | null;
  sender: Pick<User, "id" | "name"> | null;
  steps: SequenceStep[];
  template: SequenceTemplate;
}

export interface RunningSequence extends RunningSteps {
  organizationId: string;
  senderId: string;
  steps: SequenceStep[];
}

const SequenceOutlineSchema = z.object({
  campaignId: z.string(),
  isEditing: FlagSchema,
  senderId: z.string().nullable(),
  status: SequenceStatusSchema.nullable(),
  stepTypes: z
    .string()
    .transform((types): unknown => JSON.parse(types))
    .pipe(z.array(SequenceStepTypeSchema)),
});

export type SequenceOutline = z.infer<typeof SequenceOutlineSchema>;

type SequenceVersion = Pick<CampaignSequenceRow, "campaignId" | "changeId" | "version">;

/** One edit of the steps, from the press that began it to the one that ends it. */
interface SequenceEdit extends SequenceVersion {
  editingSince: Date;
}

interface SequenceMove extends SequenceVersion {
  /** The steps that don't keep their place, which no lead may have come to. */
  displaced: readonly string[];
}

interface SequenceStart extends Pick<CampaignSequenceRow, "campaignId" | "version"> {
  senderId: string;
  startedAt: Date;
  timeZone: string;
}

interface SequenceResume {
  campaignId: string;
  senderId: string;
}

interface SequencePage {
  after: string;
  limit: number;
}

const WITH_CHANGE = {
  change: {
    include: { next: { select: { id: true }, orderBy: [{ createdAt: "desc" }], take: 1 } },
  },
  sender: { select: { id: true, name: true } },
} as const satisfies Prisma.CampaignSequenceInclude;

type SequenceWithChange = Prisma.CampaignSequenceGetPayload<{ include: typeof WITH_CHANGE }>;

const RUNNING_COLUMNS = {
  campaign: { select: { organizationId: true } },
  campaignId: true,
  change: { select: { steps: true } },
  changeId: true,
  senderId: true,
} as const satisfies Prisma.CampaignSequenceSelect;

type RunningRow = Prisma.CampaignSequenceGetPayload<{ select: typeof RUNNING_COLUMNS }>;

const IS_RUNNING = {
  campaign: { organization: payingOrganization },
  editingSince: null,
  status: "running",
} as const satisfies Prisma.CampaignSequenceWhereInput;

export interface CampaignSequenceDelegate {
  findMany(args: {
    where: Prisma.CampaignSequenceWhereInput;
    select: typeof RUNNING_COLUMNS;
    orderBy: Prisma.CampaignSequenceOrderByWithRelationInput;
    take: number;
  }): Promise<RunningRow[]>;
  findUnique(args: {
    where: Prisma.CampaignSequenceWhereUniqueInput;
    include: typeof WITH_CHANGE;
  }): Promise<SequenceWithChange | null>;
  updateMany(args: {
    where: Prisma.CampaignSequenceWhereInput;
    data: Prisma.CampaignSequenceUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface CampaignSequenceRepositoryParams {
  campaignSequence: CampaignSequenceDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

function toRunning({ campaign, change, senderId, ...row }: RunningRow): RunningSequence[] {
  return senderId === null
    ? []
    : [{ ...row, ...campaign, senderId, steps: decodeSteps(change.steps) }];
}

export class CampaignSequenceRepository {
  public constructor(private readonly prisma: CampaignSequenceRepositoryParams) {}

  public async create(
    { campaignId, changeId }: Omit<SequenceVersion, "version">,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const created = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "campaign_sequence" ("campaignId", "changeId") VALUES (${campaignId}, ${changeId})
      ON CONFLICT ("campaignId") DO NOTHING
    `);

    return created > 0;
  }

  public async findByCampaignId(
    campaignId: string,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<CampaignSequence | null> {
    const row = await tx.campaignSequence.findUnique({
      where: { campaignId },
      include: WITH_CHANGE,
    });

    if (row === null) {
      return null;
    }

    const { change, changeId, editingSince, sender, status, version } = row;

    return {
      changeId,
      editingSince,
      isEditing: editingSince !== null,
      nextId: change.next[0]?.id ?? null,
      previousId: change.previousId,
      sender,
      status,
      steps: decodeSteps(change.steps),
      template: change.template,
      version,
    };
  }

  public async listOutlinesOfOrganization(
    organizationId: string,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<SequenceOutline[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT c."id" AS "campaignId", s."senderId", s."status",
        s."editingSince" IS NOT NULL AS "isEditing", (
        SELECT json_group_array(DISTINCT t."atom") FROM json_tree(h."steps") t
        WHERE t."key" = 'type'
      ) AS "stepTypes"
      FROM "campaign" c
      LEFT JOIN "campaign_sequence" s ON s."campaignId" = c."id"
      LEFT JOIN "sequence_change" h ON h."id" = s."changeId"
      WHERE c."organizationId" = ${organizationId}
    `);

    return parseRawRows("listOutlinesOfOrganization", SequenceOutlineSchema, rows);
  }

  public async findRunning(
    campaignId: string,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<RunningSequence | null> {
    const rows = await tx.campaignSequence.findMany({
      where: { ...IS_RUNNING, campaignId },
      select: RUNNING_COLUMNS,
      orderBy: { campaignId: "asc" },
      take: 1,
    });

    return rows.flatMap(toRunning)[0] ?? null;
  }

  public async listRunning(
    { after, limit }: SequencePage,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<RunningSequence[]> {
    const rows = await tx.campaignSequence.findMany({
      where: { ...IS_RUNNING, campaignId: { gt: after }, senderId: { not: null } },
      select: RUNNING_COLUMNS,
      orderBy: { campaignId: "asc" },
      take: limit,
    });

    return rows.flatMap(toRunning);
  }

  /** Starts a draft, or goes on with a paused one from the accounts of somebody else. */
  public async start(
    { campaignId, version, ...started }: SequenceStart,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: { campaignId, editingSince: null, status: { in: ["draft", "paused"] }, version },
      data: { ...started, status: "running" },
    });

    return count > 0;
  }

  public async pause(
    campaignId: string,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: { campaignId, status: { not: "draft" } },
      data: { status: "paused" },
    });

    return count > 0;
  }

  public async resume(
    { campaignId, senderId }: SequenceResume,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: { campaignId, senderId, status: { not: "draft" } },
      data: { status: "running" },
    });

    return count > 0;
  }

  /**
   * Pauses every sequence whose sender is gone: nobody, no member of its organization any more, or
   * without the account that one of its steps needs. What somebody still edits is looked at once
   * they are done.
   */
  public async pauseAbandoned(
    types: TypesOfAccounts,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "campaign_sequence" SET "status" = 'paused'
      WHERE "status" = 'running' AND "editingSince" IS NULL AND (
        NOT EXISTS (
          SELECT 1 FROM "campaign" c
          JOIN "organization" o ON o."id" = c."organizationId" AND o."deletedAt" IS NULL
          JOIN "organization_member" m ON m."organizationId" = o."id"
          WHERE c."id" = "campaign_sequence"."campaignId"
            AND m."userId" = "campaign_sequence"."senderId"
        )
        OR EXISTS (
          SELECT 1 FROM json_each(${JSON.stringify(types)}) k
          WHERE NOT EXISTS (
            SELECT 1 FROM "sending_account" a
            JOIN "campaign" c ON c."organizationId" = a."organizationId"
            WHERE c."id" = "campaign_sequence"."campaignId"
              AND a."userId" = "campaign_sequence"."senderId"
              AND a."kind" = k."key" AND a."connectedAt" IS NOT NULL
          ) AND EXISTS (
            SELECT 1 FROM "sequence_change" h, json_tree(h."steps") n
            WHERE h."id" = "campaign_sequence"."changeId" AND n."key" = 'type'
              AND n."atom" IN (SELECT "value" FROM json_each(k."value"))
          )
        )
      )
    `);
  }

  /** Nobody goes on from here until the edit is done. */
  public async startEditing(
    campaignId: string,
    editingSince: Date,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.campaignSequence.updateMany({
      where: { campaignId, editingSince: null, status: { not: "draft" } },
      data: { editingSince },
    });
  }

  /** Ends this very edit and no later one, unless the steps changed since they were looked at. */
  public async finishEditing(
    edit: SequenceEdit,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: edit,
      data: { editingSince: null },
    });

    return count > 0;
  }

  /** Puts other steps in place, as long as it is a draft or somebody edits it. */
  public async moveTo(
    { campaignId, changeId, displaced, version }: SequenceMove,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const moved = await tx.$executeRaw(Prisma.sql`
      UPDATE "campaign_sequence" SET "changeId" = ${changeId}, "version" = "version" + 1
      WHERE "campaignId" = ${campaignId} AND "version" = ${version}
        AND ("status" = 'draft' OR "editingSince" IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM json_each(${JSON.stringify(displaced)}) d
          WHERE ${isPassed(campaignId, Prisma.sql`d."value"`)}
        )
    `);

    return moved > 0;
  }

  /** Which of the steps a lead came to. */
  public async listPassed(
    campaignId: string,
    stepIds: readonly string[],
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT p."value" AS "id" FROM json_each(${JSON.stringify(stepIds)}) p
      WHERE ${isPassed(campaignId, Prisma.sql`p."value"`)}
    `);

    return parseRawRows("listPassed", IdRowSchema, rows).map(({ id }) => id);
  }
}
