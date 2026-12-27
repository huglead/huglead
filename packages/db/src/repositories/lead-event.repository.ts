import type { LeadEvent, LeadEventType, Prisma } from "@prisma/client";

export interface LeadEventDelegate {
  create(args: { data: Prisma.LeadEventUncheckedCreateInput }): Promise<LeadEvent>;
  deleteMany(args: {
    where: { id: string } | { leadId: string; type: { in: LeadEventType[] } };
  }): Promise<{ count: number }>;
  findMany(args: {
    where: { leadId: string };
    orderBy: { createdAt: "asc" };
  }): Promise<LeadEvent[]>;
}

export interface LeadEventRepositoryParams {
  leadEvent: LeadEventDelegate;
}

export class LeadEventRepository {
  public constructor(private readonly prisma: LeadEventRepositoryParams) {}

  public async append(
    data: Prisma.LeadEventUncheckedCreateInput,
    tx: LeadEventRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadEvent.create({ data });
  }

  public async listByLeadId(
    leadId: string,
    tx: LeadEventRepositoryParams = this.prisma,
  ): Promise<LeadEvent[]> {
    return tx.leadEvent.findMany({ where: { leadId }, orderBy: { createdAt: "asc" } });
  }

  public async deleteById(id: string, tx: LeadEventRepositoryParams = this.prisma): Promise<void> {
    await tx.leadEvent.deleteMany({ where: { id } });
  }

  public async deleteByTypes(
    leadId: string,
    types: readonly LeadEventType[],
    tx: LeadEventRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadEvent.deleteMany({ where: { leadId, type: { in: [...types] } } });
  }
}
