import {
  SequenceStatusSchema,
  SequenceStepTypeSchema,
  type SequenceStep,
  type SequenceTemplate,
} from "@huglead/storage-values";
import type { CampaignSequence as CampaignSequenceRow, User } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { parseRawRows } from "./row-page.js";
import { decodeSteps } from "./sequence-change.repository.js";

export interface CampaignSequence extends Pick<
  CampaignSequenceRow,
  "changeId" | "status" | "version"
> {
  nextId: string | null;
  previousId: string | null;
  sender: Pick<User, "id" | "name"> | null;
  steps: SequenceStep[];
  template: SequenceTemplate;
}

const SequenceOutlineSchema = z.object({
  campaignId: z.string(),
  status: SequenceStatusSchema.nullable(),
  stepTypes: z
    .string()
    .transform((types): unknown => JSON.parse(types))
    .pipe(z.array(SequenceStepTypeSchema)),
});

export type SequenceOutline = z.infer<typeof SequenceOutlineSchema>;

type SequenceMove = Pick<CampaignSequenceRow, "campaignId" | "changeId" | "version">;

const WITH_CHANGE = {
  change: {
    include: { next: { select: { id: true }, orderBy: [{ createdAt: "desc" }], take: 1 } },
  },
  sender: { select: { id: true, name: true } },
} as const satisfies Prisma.CampaignSequenceInclude;

type SequenceWithChange = Prisma.CampaignSequenceGetPayload<{ include: typeof WITH_CHANGE }>;

export interface CampaignSequenceDelegate {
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

    const { change, changeId, sender, status, version } = row;

    return {
      changeId,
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
      SELECT c."id" AS "campaignId", s."status", (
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
