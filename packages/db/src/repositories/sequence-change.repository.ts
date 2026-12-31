import { type SequenceStep, SequenceStepShapesSchema } from "@huglead/storage-values";
import type { Prisma, SequenceChange as SequenceChangeRow } from "@prisma/client";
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
}

export interface SequenceChangeRepositoryParams {
  sequenceChange: SequenceChangeDelegate;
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

  public async deleteUnused(
    id: string,
    tx: SequenceChangeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sequenceChange.deleteMany({ where: { id, sequence: null } });
  }
}
