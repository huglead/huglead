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
import { parseRawRows } from "./row-page.js";
import type { RunningSteps } from "./running-sequence.js";
import { decodeSteps } from "./sequence-change.repository.js";

export interface CampaignSequence extends Pick<
  CampaignSequenceRow,
  "changeId" | "status" | "version"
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
  senderId: z.string().nullable(),
  status: SequenceStatusSchema.nullable(),
  stepTypes: z
    .string()
    .transform((types): unknown => JSON.parse(types))
    .pipe(z.array(SequenceStepTypeSchema)),
});

export type SequenceOutline = z.infer<typeof SequenceOutlineSchema>;

type SequenceMove = Pick<CampaignSequenceRow, "campaignId" | "changeId" | "version">;

interface SequenceStart extends Pick<CampaignSequenceRow, "campaignId" | "version"> {
  senderId: string;
  startedAt: Date;
  timeZone: string;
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
    { campaignId, changeId }: Omit<SequenceMove, "version">,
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
      SELECT c."id" AS "campaignId", s."senderId", s."status", (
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

  public async start(
    { campaignId, version, ...started }: SequenceStart,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: { campaignId, status: "draft", version },
      data: { ...started, status: "running" },
    });

    return count > 0;
  }

  public async setStatus(
    campaignId: string,
    status: "paused" | "running",
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: { campaignId, status: { not: "draft" } },
      data: { status },
    });

    return count > 0;
  }

  public async moveDraft(
    { campaignId, changeId, version }: SequenceMove,
    tx: CampaignSequenceRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.campaignSequence.updateMany({
      where: { campaignId, status: "draft", version },
      data: { changeId, version: { increment: 1 } },
    });

    return count > 0;
  }
}
