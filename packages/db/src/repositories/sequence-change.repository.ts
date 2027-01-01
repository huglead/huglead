import { type SequenceStep, SequenceStepShapesSchema } from "@huglead/storage-values";
import { Prisma, type SequenceChange as SequenceChangeRow } from "@prisma/client";
import { decodeJsonColumn } from "../d1-columns.js";

export type SequenceChangeCreate = Pick<
  SequenceChangeRow,
  "campaignId" | "createdById" | "previousId" | "template"
> & { steps: SequenceStep[] };

export interface SequenceChangeDelegate {
  create(args: {
    data: Prisma.SequenceChangeUncheckedCreateInput;
    select: { id: true };
  }): Promise<Pick<SequenceChangeRow, "id">>;
  deleteMany(args: { where: Prisma.SequenceChangeWhereInput }): Promise<{ count: number }>;
  findUnique(args: {
    where: Prisma.SequenceChangeWhereUniqueInput;
    select: { steps: true };
  }): Promise<Pick<SequenceChangeRow, "steps"> | null>;
}

export interface SequenceChangeRepositoryParams {
  sequenceChange: SequenceChangeDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

interface UnreachableChanges {
  campaignId: string;
  undoLimit: number;
}

export function decodeSteps(steps: unknown): SequenceStep[] {
  return decodeJsonColumn("sequence_change.steps", SequenceStepShapesSchema, steps);
}

export class SequenceChangeRepository {
  public constructor(private readonly prisma: SequenceChangeRepositoryParams) {}

  public async create(
    change: SequenceChangeCreate,
    tx: SequenceChangeRepositoryParams = this.prisma,
  ): Promise<string> {
    const { id } = await tx.sequenceChange.create({ data: change, select: { id: true } });
    return id;
  }

  public async findSteps(
    id: string,
    tx: SequenceChangeRepositoryParams = this.prisma,
  ): Promise<SequenceStep[] | null> {
    const change = await tx.sequenceChange.findUnique({ where: { id }, select: { steps: true } });
    return change === null ? null : decodeSteps(change.steps);
  }

  public async deleteUnused(
    id: string,
    tx: SequenceChangeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sequenceChange.deleteMany({ where: { id, sequence: null } });
  }

  public async deleteUnreachable(
    { campaignId, undoLimit }: UnreachableChanges,
    tx: SequenceChangeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      WITH RECURSIVE "held" ("id", "previousId") AS (
        SELECT h."id", h."previousId" FROM "campaign_sequence" s
        JOIN "sequence_change" h ON h."id" = s."changeId"
        WHERE s."campaignId" = ${campaignId}
      ), "before" ("id", "previousId", "distance") AS (
        SELECT "id", "previousId", 0 FROM "held"
        UNION ALL
        SELECT h."id", h."previousId", b."distance" + 1 FROM "before" b
        JOIN "sequence_change" h ON h."id" = b."previousId"
        WHERE b."distance" < ${undoLimit}
      ), "after" ("id") AS (
        SELECT "id" FROM "held"
        UNION ALL
        SELECT h."id" FROM "after" a JOIN "sequence_change" h ON h."previousId" = a."id"
      )
      DELETE FROM "sequence_change"
      WHERE "campaignId" = ${campaignId}
        AND "id" NOT IN (SELECT "id" FROM "before")
        AND "id" NOT IN (SELECT "id" FROM "after")
    `);
  }
}
