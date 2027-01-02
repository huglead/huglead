import { DomainStatus } from "@huglead/storage-values";
import { type Domain as DomainRow, Prisma } from "@prisma/client";

export type Domain = DomainRow;

const openOrders: DomainStatus[] = [DomainStatus.ordering, DomainStatus.registering];

export interface NewDomain {
  name: string;
  organizationId: string;
  userId: string;
}

export interface DomainChange {
  inboxkitId?: string;
  status: DomainStatus;
}

interface ListOrdersInput {
  after: string;
  limit: number;
  orderedBefore: Date;
}

export interface DomainDelegate {
  deleteMany(args: { where: Prisma.DomainWhereInput }): Promise<{ count: number }>;
  findFirst(args: { where: Prisma.DomainWhereInput }): Promise<Domain | null>;
  findMany(args: {
    where: Prisma.DomainWhereInput;
    orderBy: Prisma.DomainOrderByWithRelationInput[];
    take?: number;
  }): Promise<Domain[]>;
  findUnique(args: { where: Prisma.DomainWhereUniqueInput }): Promise<Domain | null>;
  updateMany(args: {
    where: Prisma.DomainWhereInput;
    data: Prisma.DomainUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface DomainRepositoryParams {
  domain: DomainDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class DomainRepository {
  public constructor(private readonly prisma: DomainRepositoryParams) {}

  public async listOfOrganization(
    organizationId: string,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<Domain[]> {
    return tx.domain.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  public async hasPlace(
    userId: string,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const taken = await tx.domain.findFirst({
      where: { userId, status: { not: DomainStatus.failed } },
    });

    return taken === null;
  }

  public async takePlace(
    { name, organizationId, userId }: NewDomain,
    at: Date,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<string | null> {
    const id = crypto.randomUUID();
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "domain" (
        "id", "organizationId", "userId", "name", "status", "createdAt", "updatedAt"
      )
      SELECT ${id}, ${organizationId}, ${userId}, ${name}, ${DomainStatus.ordering}, ${at}, ${at}
      WHERE EXISTS (
        SELECT 1 FROM "organization" o WHERE o."id" = ${organizationId} AND o."deletedAt" IS NULL
      )
        AND NOT EXISTS (
          SELECT 1 FROM "domain" d
          WHERE d."status" <> ${DomainStatus.failed}
            AND (
              d."organizationId" = ${organizationId}
              OR d."userId" = ${userId}
              OR d."name" = ${name}
            )
        )
    `);

    return inserted > 0 ? id : null;
  }

  public async claimOrder(
    id: string,
    orderedAt: Date,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.domain.updateMany({
      where: { id, orderedAt: null, status: DomainStatus.ordering },
      data: { orderedAt },
    });

    return count > 0;
  }

  public async dropRefused(id: string, tx: DomainRepositoryParams = this.prisma): Promise<void> {
    await tx.domain.deleteMany({ where: { id, inboxkitId: null, status: DomainStatus.ordering } });
  }

  public async dropUnclaimed(
    createdBefore: Date,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.domain.deleteMany({
      where: {
        createdAt: { lt: createdBefore },
        orderedAt: null,
        status: DomainStatus.ordering,
      },
    });
  }

  public async listOrders(
    { after, limit, orderedBefore }: ListOrdersInput,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<Domain[]> {
    return tx.domain.findMany({
      where: {
        id: { gt: after },
        orderedAt: { lt: orderedBefore },
        status: { in: openOrders },
      },
      orderBy: [{ id: "asc" }],
      take: limit,
    });
  }

  public async findByInboxkitId(
    inboxkitId: string,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<Domain | null> {
    return tx.domain.findUnique({ where: { inboxkitId } });
  }

  public async moveOn(
    { id, status }: Pick<Domain, "id" | "status">,
    change: DomainChange,
    tx: DomainRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.domain.updateMany({ where: { id, status }, data: change });
    return count > 0;
  }

  public async listStuck(tx: DomainRepositoryParams = this.prisma): Promise<Domain[]> {
    return tx.domain.findMany({
      where: { status: DomainStatus.stuck },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }
}
